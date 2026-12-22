// Googleログインとクラウド同期(Supabase無料枠)。config.jsが空なら何もしない
(() => {
  if (!SUPABASE_URL || !SUPABASE_KEY || !window.supabase) return;
  const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY), K = window.kakeibo, OWNER = 'kakeibo-sync-user';
  window.kakeiboSb = sb; // 写真の同期(photos.js)でも使う
  let user = null, running = false, again = false, timer;
  const status = t => $('sync').textContent = t;

  // 手元と手元以外を合体 → 差があるものだけ送る。記帳はIDで合体するので、2台で同時に編集しても消えない
  async function run() {
    if (!user) return;
    if (running) return again = true;
    running = true;
    try {
      status('同期中…');
      const {data: rows, error} = await sb.from('kakeibo_parts').select('key,data');
      if (error) throw error;
      const remote = new Map(rows.map(r => [r.key, r.data]));
      for (const [k, v] of remote) K.merge(k, v);
      const send = K.keys().map(k => ({key:k, data:K.part(k)})).filter(r => remote.get(r.key) !== r.data)
        .map(r => ({...r, user_id:user.id, updated_at:new Date().toISOString()}));
      if (send.length) {
        const res = await sb.from('kakeibo_parts').upsert(send, {onConflict:'user_id,key'});
        if (res.error) throw res.error;
      }
      status('同期済み(' + user.email + ')');
    } catch { status('同期できませんでした。データは端末に残っています。'); }
    running = false;
    if (again) { again = false; schedule(); }
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(run, 800); };
  K.onChange = schedule;

  $('login').hidden = false;
  $('login').onclick = () => user
    ? sb.auth.signOut()
    : sb.auth.signInWithOAuth({provider:'google', options:{redirectTo: location.origin + location.pathname}});
  sb.auth.onAuthStateChange((event, session) => {
    user = session?.user || null;
    $('login').textContent = user ? 'ログアウト' : 'Googleでログイン';
    if (!user) status('ログインすると他の端末と同期できます');
    else {
      // この端末に別のアカウントのデータが入っているときは、混ざらないように同期しない
      const owner = localStorage.getItem(OWNER);
      if (owner && owner !== user.id) { user = null; status('この端末では別のGoogleアカウントで同期済みです。ログアウトして元のアカウントでログインしてください。'); }
      else { localStorage.setItem(OWNER, user.id); schedule(); }
    }
    window.dispatchEvent(new CustomEvent('kakeibo-user', {detail: user}));
  });
  window.addEventListener('online', schedule);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  setInterval(() => { if (!document.hidden) schedule(); }, 30000);
})();
