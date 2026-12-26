// Kos platform layer.
// Kos was first written to run inside Claude, which gave it a small document
// store, an account id and an AI helper through `claude.use(name)`. This file
// provides the same interface on its own:
//   - storage on the phone (always), synced to Supabase when signed in
//   - email sign-in, so a diary follows you across devices
//   - AI through a Supabase edge function that holds the API key
//   - families, so the Level board updates by itself
(() => {
  if (window.claude?.use) return; // running inside Claude, which provides all of this itself
  const C = window.KOS_CONFIG || {};
  const sb = C.supabaseUrl && C.supabaseAnonKey && window.supabase
    ? window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey)
    : null;
  const PRE = 'kos-store:';
  const clone = o => JSON.parse(JSON.stringify(o ?? null));
  const merge = (a, b) => {
    for (const k in b) a[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])
      ? merge(a[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? a[k] : {}, b[k])
      : b[k];
    return a;
  };
  const read = k => { try { return JSON.parse(localStorage.getItem(PRE + k) || 'null') } catch { return null } };
  const write = (k, v) => { try { localStorage.setItem(PRE + k, JSON.stringify(v)) } catch {} };

  let session = null;
  const started = (async () => {
    if (!sb) return;
    try { session = (await sb.auth.getSession()).data.session } catch {}
    sb.auth.onAuthStateChange((ev, s) => {
      const was = session?.user?.id || null, now = s?.user?.id || null;
      session = s;
      if (was !== now && ev !== 'INITIAL_SESSION' && ev !== 'TOKEN_REFRESHED') location.reload();
    });
  })();
  const uid = () => session?.user?.id || 'local';
  const cloud = () => !!(sb && session);

  // ---- documents ----
  function makeDb(id) {
    const st = read(id) || { docs: {}, dirty: {} };
    const subs = new Set();
    let synced = id === 'local', moved = false;
    const keep = () => write(id, st);
    const emit = fromCache => {
      const docs = Object.entries(st.docs).filter(x => x[1]).map(([k, d]) => ({ id: k, exists: true, data: () => d, metadata: { fromCache, hasPendingWrites: false } }));
      const q = { docs, size: docs.length, empty: !docs.length, metadata: { fromCache, hasPendingWrites: false }, docChanges: () => [] };
      for (const f of subs) try { f(q) } catch (e) { console.error(e) }
    };
    let pushing = null;
    async function push() {
      if (!cloud() || !navigator.onLine) return;
      if (pushing) return pushing.then(push);
      const ids = Object.keys(st.dirty);
      if (!ids.length) return;
      const sent = Object.fromEntries(ids.map(k => [k, JSON.stringify(st.docs[k])]));
      pushing = (async () => {
        const { error } = await sb.from('kos_docs').upsert(ids.map(k => ({ user_id: id, id: k, data: st.docs[k] ?? null, updated_at: new Date().toISOString() })));
        if (!error) { for (const k of ids) if (JSON.stringify(st.docs[k]) === sent[k]) delete st.dirty[k]; keep() }
      })().finally(() => { pushing = null });
      return pushing;
    }
    async function pull() {
      const { data, error } = await sb.from('kos_docs').select('id,data').eq('user_id', id);
      if (error) throw error;
      if (!data.length && !Object.keys(st.docs).length) {
        // First sign-in on this phone: carry over what was logged before signing in.
        const before = read('local');
        if (before && Object.keys(before.docs || {}).length) {
          st.docs = clone(before.docs);
          for (const k in st.docs) st.dirty[k] = true;
          moved = true;
        }
      }
      for (const r of data) if (!st.dirty[r.id]) st.docs[r.id] = r.data;
      keep();
    }
    function listen() {
      try {
        sb.channel('kos-docs-' + id)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'kos_docs', filter: 'user_id=eq.' + id }, p => {
            const r = p.new;
            if (!r?.id || st.dirty[r.id]) return;
            st.docs[r.id] = r.data; keep(); emit(false);
          })
          .subscribe();
      } catch {}
    }
    async function sync() {
      try {
        await pull(); synced = true; emit(false); await push();
        // Once it is safely in the account, clear the signed-out copy so it can't be carried into another account.
        if (moved && !Object.keys(st.dirty).length) { moved = false; try { localStorage.removeItem(PRE + 'local') } catch {} }
      }
      catch { synced = true; emit(false) } // offline: carry on with what is on the phone
    }
    addEventListener('online', () => { if (cloud()) push().catch(() => {}) });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && cloud()) sync() });
    const ref = path => {
      const k = String(path).split('/').pop();
      const save = v => { st.docs[k] = v; st.dirty[k] = true; keep(); emit(!synced); push().catch(() => {}); return Promise.resolve() };
      return {
        id: k, path,
        get: async () => ({ id: k, exists: !!st.docs[k], data: () => st.docs[k] ?? undefined, metadata: { fromCache: !synced, hasPendingWrites: false } }),
        set: async d => save(clone(d)),
        update: async d => save(merge(clone(st.docs[k] || {}), clone(d))),
        delete: async () => save(null),
        onSnapshot(next) { const f = q => next({ id: k, exists: !!st.docs[k], data: () => st.docs[k], metadata: q.metadata }); subs.add(f); setTimeout(() => emit(!synced)); return () => subs.delete(f) }
      };
    };
    const db = {
      doc: ref,
      collection: () => ({
        doc: k => ref(String(k)),
        onSnapshot(next) { subs.add(next); setTimeout(() => emit(!synced)); return () => subs.delete(next) },
        get: async () => ({ docs: Object.entries(st.docs).filter(x => x[1]).map(([k, d]) => ({ id: k, exists: true, data: () => d })) })
      })
    };
    if (id !== 'local') { sync(); listen() }
    return db;
  }

  // ---- AI ----
  const toB64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(b) });
  async function ask(input, opts = {}) {
    const prompt = typeof input === 'string' ? input : input.filter(m => m.role === 'user').at(-1)?.content || '';
    const images = await Promise.all((opts.images || []).slice(0, 2).map(toB64));
    const { data, error } = await sb.functions.invoke('kos-ai', { body: { prompt, images } });
    if (error) {
      const s = error.context?.status;
      throw { code: s === 429 ? 'rate_limited' : s === 401 ? 'not_granted' : 'unavailable', message: String(error.message || 'AI request failed') };
    }
    return { text: String(data?.text || ''), truncated: false };
  }
  function pickJson(t) {
    const s = t.replace(/```(json)?/g, '');
    for (const [a, b] of [['[', ']'], ['{', '}']]) {
      const i = s.indexOf(a), j = s.lastIndexOf(b);
      if (i >= 0 && j > i) { try { return JSON.parse(s.slice(i, j + 1)) } catch {} }
    }
    throw { code: 'unavailable', message: 'The answer was not readable' };
  }
  const sample = Object.assign((i, o) => ask(i, o), {
    json: async (i, o) => pickJson((await ask(i, o)).text),
    limits: async () => ({ images: true, webSearch: false })
  });

  // ---- families ----
  const code = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), n => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join('');
  const family = {
    get available() { return cloud() },
    async mine() {
      const { data, error } = await sb.from('kos_members').select('family_code').eq('user_id', uid()).limit(1);
      if (error) throw error;
      return data[0]?.family_code || null;
    },
    async members(fc) {
      const { data, error } = await sb.from('kos_members').select('user_id,card,updated_at').eq('family_code', fc);
      if (error) throw error;
      return data.map(r => ({ ...(r.card || {}), me: r.user_id === uid(), at: r.updated_at }));
    },
    async create(card) {
      for (let i = 0; i < 4; i++) {
        const c = code();
        const { error } = await sb.from('kos_families').insert({ code: c });
        if (!error) { await family.join(c, card); return c }
      }
      throw new Error('Could not make a family code');
    },
    async join(c, card) {
      const fc = String(c).toUpperCase().replace(/[^A-Z0-9]/g, '');
      const { data: ok, error: e1 } = await sb.rpc('kos_family_exists', { fc });
      if (e1) throw e1;
      if (!ok) throw new Error('No family has that code');
      // A plain insert: the database rules only let you read a family's rows once you're in it.
      const { error } = await sb.from('kos_members').insert({ family_code: fc, user_id: uid(), card, updated_at: new Date().toISOString() });
      if (error && error.code !== '23505') throw error; // 23505: already in this family
      if (error) await family.publish(fc, card);
      return fc;
    },
    async publish(fc, card) {
      const { error } = await sb.from('kos_members').update({ card, updated_at: new Date().toISOString() }).eq('family_code', fc).eq('user_id', uid());
      if (error) throw error;
    },
    async leave(fc) {
      const { error } = await sb.from('kos_members').delete().eq('family_code', fc).eq('user_id', uid());
      if (error) throw error;
    }
  };

  // ---- account ----
  window.kosAccount = {
    get configured() { return !!sb },
    get email() { return session?.user?.email || '' },
    async signIn(email) {
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
    },
    async signOut() { const id = uid(); await sb.auth.signOut(); try { localStorage.removeItem(PRE + id) } catch {} }
  };
  window.kosFamily = family;

  const memo = {};
  window.claude = {
    use: name => memo[name] ??= started.then(() => {
      if (name === 'db') return makeDb(uid());
      if (name === 'user') return { id: async () => uid(), me: async () => ({ id: uid() }), can: async () => true, canEdit: async () => true, isOwner: async () => true };
      if (name === 'sample') return cloud() ? sample : null;
      return null;
    })
  };
})();
