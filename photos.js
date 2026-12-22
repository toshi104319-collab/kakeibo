// レシート写真:端末内(IndexedDB)に保存し、ログイン中はSupabaseで他の端末と同期する
(() => {
  const ST = 'photos', OWNER = 'kakeibo-photos-owner';
  let dbp, user = null, urls = [], vurl = null, cur = null, busy = false, again = false, mem = false;
  const memory = new Map(); // IndexedDBが使えない環境での一時保存(ページを閉じると消える)
  const status = t => $('pstatus').textContent = t;

  const db = () => dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('kakeibo-photos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, {keyPath:'id'});
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const fake = {
    getAll: () => ({result:[...memory.values()]}),
    get: id => { const r = {result:memory.get(id)}; queueMicrotask(() => r.onsuccess?.()); return r; },
    put: p => { memory.set(p.id, p); return {result:p.id}; },
    delete: id => { memory.delete(id); return {}; },
    clear: () => { memory.clear(); return {}; }
  };
  const tx = async (mode, fn) => {
    let d;
    if (!mem) {
      try { d = await db(); }
      catch { mem = true; status('この環境では端末に保存できないため、ページを閉じると写真は消えます。'); }
    }
    if (!d) { const out = fn(fake); await new Promise(r => setTimeout(r)); return out?.result; }
    return new Promise((res, rej) => {
      const t = d.transaction(ST, mode), out = fn(t.objectStore(ST));
      t.oncomplete = () => res(out?.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  };
  const all = () => tx('readonly', s => s.getAll());
  const get = id => tx('readonly', s => s.get(id));
  const put = p => tx('readwrite', s => s.put(p));
  // 読み込みから書き込みまでを1つの処理で行い、途中の変更を上書きしない
  const patch = (id, fn) => tx('readwrite', s => {
    const r = s.get(id);
    r.onsuccess = () => { if (r.result) { fn(r.result); s.put(r.result); } };
  });

  // 撮った写真を長辺1600pxのJPEGに縮小して保存量を抑える
  async function shrink(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, {imageOrientation:'from-image'}); }
    catch { bmp = await createImageBitmap(file); }
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(), 'image/jpeg', 0.8));
  }

  async function draw() {
    let list;
    try { list = (await all()).filter(p => !p.deleted); }
    catch { $('photosNew').textContent = 'このブラウザでは写真を保存できません。'; return; }
    list.sort((a,b) => a.taken < b.taken ? 1 : -1);
    urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
    const card = p => {
      let img = '<span class="wait">読み込み中</span>';
      if (p.blob) { const u = URL.createObjectURL(p.blob); urls.push(u); img = `<img src="${u}" alt="レシート">`; }
      return `<button type="button" class="ph" data-id="${p.id}">${img}</button>`;
    };
    const fresh = list.filter(p => !p.recorded), done = list.filter(p => p.recorded);
    $('photosNew').innerHTML = fresh.map(card).join('') || '<p>未記録の写真はありません。カメラで撮影するとここに入ります。</p>';
    $('photosDone').innerHTML = done.map(card).join('') || '<p>記録済みにした写真がここに入ります。</p>';
    $('pcount').textContent = fresh.length ? `${fresh.length}枚` : '';
    $('pdcount').textContent = done.length ? `${done.length}枚` : '';
  }

  async function show() {
    const p = await get(cur);
    if (!p) return $('viewer').close();
    if (vurl) URL.revokeObjectURL(vurl);
    vurl = p.blob ? URL.createObjectURL(p.blob) : null;
    $('vimg').src = vurl || '';
    $('vrec').textContent = p.recorded ? '未記録に戻す' : '記録済みにする';
    $('vdel').textContent = '削除';
    $('vinfo').textContent = new Date(p.taken).toLocaleString('ja-JP') + ' に撮影';
  }

  $('shot').onchange = async ev => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      let blob;
      try { blob = await shrink(f); } catch { blob = f; }
      await put({id:crypto.randomUUID?.() || Date.now() + '-' + Math.random(), taken:new Date().toISOString(), blob, recorded:false, deleted:false, at:Date.now(), up:false, dirty:true});
      await draw(); sync();
    } catch (e) { status('写真を保存できませんでした(' + (e?.name || '原因不明') + ')。'); }
  };
  const open = async ev => {
    const b = ev.target.closest('.ph');
    if (!b) return;
    cur = b.dataset.id; await show(); $('viewer').showModal();
  };
  $('photosNew').onclick = $('photosDone').onclick = open;
  $('vclose').onclick = () => $('viewer').close();
  $('viewer').onclose = () => { if (vurl) URL.revokeObjectURL(vurl); vurl = null; $('vimg').src = ''; };
  $('vrec').onclick = async () => {
    await patch(cur, p => { p.recorded = !p.recorded; p.at = Date.now(); p.dirty = true; });
    await show(); draw(); sync();
  };
  $('vdel').onclick = async () => {
    if ($('vdel').textContent === '削除') return $('vdel').textContent = '本当に削除';
    const p = await get(cur);
    // まだ送っていない写真は消すだけ、送った写真は削除を他の端末にも伝える
    if (p?.up) await patch(cur, p => Object.assign(p, {deleted:true, blob:null, at:Date.now(), dirty:true}));
    else await tx('readwrite', s => s.delete(cur));
    $('viewer').close(); draw(); sync();
  };

  // ---- 他の端末との同期(写真は最後に変更した方を採用) ----
  async function run(sb, uid) {
    let owner = null;
    try { owner = localStorage.getItem(OWNER); } catch {}
    // 別のアカウントでログインしたら、前のアカウントの写真は混ぜない
    if (owner && owner !== uid) await tx('readwrite', s => s.clear());
    try { localStorage.setItem(OWNER, uid); } catch {}

    const {data: rows, error} = await sb.from('kakeibo_photos').select('id,taken_at,recorded,deleted,at');
    if (error) throw error;
    const local = new Map((await all()).map(p => [p.id, p]));
    for (const r of rows) {
      const l = local.get(r.id);
      if (!l) {
        if (!r.deleted) await put({id:r.id, taken:r.taken_at, blob:null, recorded:r.recorded, deleted:false, at:r.at, up:true, dirty:false});
      } else if (r.at > l.at) {
        await patch(r.id, p => { Object.assign(p, {recorded:r.recorded, deleted:r.deleted, at:r.at, dirty:false}); if (r.deleted) p.blob = null; });
      } else if (r.at < l.at) await patch(r.id, p => { p.dirty = true; });
    }
    const bucket = sb.storage.from('receipts');
    for (const l of await all()) {
      if (!l.dirty) continue;
      if (!l.deleted && !l.up) {
        const {error: e} = await bucket.upload(`${uid}/${l.id}.jpg`, l.blob, {contentType:'image/jpeg'});
        if (e && !/exist|duplicate/i.test(e.message)) throw e;
        await patch(l.id, p => { p.up = true; });
      }
      const {error: e} = await sb.from('kakeibo_photos').upsert({id:l.id, taken_at:l.taken, recorded:l.recorded, deleted:l.deleted, at:l.at});
      if (e) throw e;
      if (l.deleted) await bucket.remove([`${uid}/${l.id}.jpg`]);
      await patch(l.id, p => { if (p.at === l.at) p.dirty = false; });
    }
    for (const l of await all()) {
      if (l.deleted || l.blob) continue;
      const {data: blob, error: e} = await bucket.download(`${uid}/${l.id}.jpg`);
      if (!e) await patch(l.id, p => { if (!p.deleted) p.blob = blob; });
    }
    await draw();
  }
  async function sync() {
    const sb = window.kakeiboSb;
    if (!sb || !user) return;
    if (busy) { again = true; return; }
    busy = true;
    try { await run(sb, user.id); status('同期済み'); }
    catch { status('同期できませんでした。写真は端末に残っています。'); }
    busy = false;
    if (again) { again = false; sync(); }
  }
  window.addEventListener('kakeibo-user', ev => {
    user = ev.detail;
    status(user ? '同期中…' : 'ログインすると他の端末と同期できます');
    sync();
  });
  window.addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

  status('写真はこの端末に保存されます。');
  draw();
})();
