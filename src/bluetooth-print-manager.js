/* Local-only Bluetooth print history manager; never sends slips to a server. */
(function(root) {
  'use strict';
  if (!root) return;
  const KEY = 'TSH_PRINT_HISTORY_V1';
  const DELETED_KEY = 'TSH_PRINT_HISTORY_DELETED_V1';
  const utils = root.TSHPrintHistoryUtils;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const read = () => { try { const data = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(data) ? data : []; } catch { return []; } };
  const RETENTION_MS = 24 * 60 * 60 * 1000;
  const stamp = item => Number(item.createdAt || item.lastPrintedAt || Date.parse(item.date || '')) || 0;
  const keep = entries => entries.filter(item => stamp(item) && Date.now() - stamp(item) < RETENTION_MS && Date.now() >= stamp(item) - 60000);
  const write = entries => localStorage.setItem(KEY, JSON.stringify(keep(entries).slice(-1000)));
  function markDeleted(ids) {
    const now=Date.now(), ledger={};
    try {
      const saved=JSON.parse(localStorage.getItem(DELETED_KEY)||'{}');
      if(saved&&typeof saved==='object'&&!Array.isArray(saved))
        Object.entries(saved).forEach(([id,time])=>{if(Number(time)>now-48*60*60*1000)ledger[id]=Number(time);});
    } catch {}
    ids.map(String).filter(Boolean).forEach(id=>ledger[id]=now);
    localStorage.setItem(DELETED_KEY,JSON.stringify(ledger));
    // If a user explicitly started a sync, also send the tombstone through the attached bridge.
    ids.forEach(id=>{try{root.CuncunRecentPhoiHooks?.deleted(id);}catch{}});
  }
  const cleanSlipText=value=>String(value??'')
    .replace(/\\r\\n/g,'\n').replace(/\\n/g,'\n').replace(/\\r/g,'\n');
  function region(item) {
    const norm=value=>String(value||'').toLocaleLowerCase('vi').normalize('NFD')
      .replace(/[\u0300-\u036f]/g,'').replace(/[đ₫]/g,'d')
      .replace(/[^a-z0-9]+/g,' ').trim();
    const field=norm(item.region||item.station||'');
    if(/^(?:mn|mien nam|nam)$/.test(field))return 'MN';
    if(/^(?:mt|mien trung|trung)$/.test(field))return 'MT';
    if(/^(?:mb|mien bac|bac|hn|hanoi|ha noi)$/.test(field))return 'MB';

    const receiptText=String(item.text||'');
    if(receiptText.startsWith('[[TABLE80]]')){
      try{
        const payload=JSON.parse(receiptText.slice(11));
        const codes=[...new Set((payload.items||[]).map(x=>String(x.region||'').toUpperCase()).filter(x=>['MN','MT','MB'].includes(x)))];
        if(codes.length===1)return codes[0];
      }catch{}
    }
    const raw=cleanSlipText(item.raw||item.text||item.message||'');
    const lines=raw.split(/\r?\n/).map(norm).filter(Boolean);
    const first=lines[0]||'';
    const compact=norm(raw).match(/(?:^|\s)[234]d(mn|mt|mb)(?=\s|$)/);
    if(compact)return compact[1]==='mt'?'MT':compact[1]==='mb'?'MB':'MN';
    if(/^(?:mb|bac|mien bac|hn|hanoi|ha noi)(?:\s|$)/.test(first))return 'MB';
    if(/^(?:mt|trung|mien trung)(?:\s|$)/.test(first))return 'MT';
    if(/^(?:mn|nam|mien nam)(?:\s|$)/.test(first))return 'MN';

    const text=norm(raw),hits=[];
    const aliases={
      MB:['ha noi','hanoi','mien bac','nam dinh','thai binh','hai phong','quang ninh','bac ninh','thanh hoa','nghe an','ha tinh','ha giang','lao cai','yen bai','tuyen quang','cao bang','lang son','bac giang','bac kan','thai nguyen','phu tho','vinh phuc','ha nam','ninh binh','hoa binh','son la','lai chau','dien bien','hai duong','hung yen'],
      MT:['mien trung','da nang','dnang','quang nam','qnam','khanh hoa','kh','binh dinh','bdinh','quang tri','qtri','gia lai','glai','ninh thuan','nthuan','quang ngai','qngai','kon tum','ktum','hue','phu yen','pyen','quang binh','qbinh','dak lak','dlak','dak nong'],
      MN:['mien nam','tp hcm','tphcm','hcm','tph','dong thap','dthap','ca mau','cmau','tien giang','tgiang','kien giang','kgiang','ben tre','btre','vung tau','vtau','dong nai','dnai','can tho','ctho','tay ninh','tninh','an giang','agiang','vinh long','vlong','tra vinh','trvinh','binh duong','bduong','long an','lan','bac lieu','blieu','soc trang','sctrang','hau giang','hgiang','binh phuoc','bphuoc','lam dong','ldong','da lat','dalat','binh thuan','bthuan']
    };
    for(const [code,list] of Object.entries(aliases))for(const alias of list){
      let pos=text.indexOf(alias);
      while(pos>=0){
        const end=pos+alias.length;
        if((pos===0||text[pos-1]===' ')&&(end===text.length||text[end]===' ')){hits.push({code,index:pos,length:alias.length});break;}
        pos=text.indexOf(alias,pos+1);
      }
    }
    hits.sort((x,y)=>x.index-y.index||y.length-x.length);
    return hits[0]?.code||'KHÁC';
  }
  const dayKey = item => {
    const t = stamp(item);
    if (t) { const d = new Date(t); return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); }
    return String(item.date || '').slice(0,10);
  };
  const currentDay = () => dayKey({createdAt:Date.now()});

  async function copyToClipboard(text) {
    if (!text.trim()) throw Error('Không có nội dung phơi để sao chép.');
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(text); return; } catch (_) { /* iOS fallback */ }
    }
    const el = document.createElement('textarea');
    el.value = text;
    el.style.cssText = 'position:fixed;top:0;left:-9999px';
    document.body.appendChild(el);
    el.focus(); el.select(); el.setSelectionRange(0, el.value.length);
    const copied = document.execCommand('copy');
    el.remove();
    if (!copied) throw Error('iPhone không cho phép sao chép. Hãy thử lại bằng Safari.');
  }

  function open() {
    document.getElementById('bluetoothPrintManager')?.remove();
    const backdrop = document.createElement('div');
    backdrop.id = 'bluetoothPrintManager';
    backdrop.style.cssText = 'position:fixed;inset:0;z-index:310000;background:rgba(15,23,42,.64);padding:12px;overflow:auto;display:flex;align-items:flex-start;justify-content:center';
    backdrop.innerHTML = `<section style="width:min(780px,100%);margin:0 auto;background:#f8fafc;border-radius:22px;overflow:hidden;box-shadow:0 18px 55px #0003;max-height:calc(100dvh - 35px);overflow-y:auto">
      <header style="position:sticky;top:0;z-index:1;background:#172554;color:#fff;padding:12px;display:flex;align-items:center;gap:9px">
        <strong style="flex:1">🖨️ QUẢN LÝ PHƠI IN</strong><button type="button" data-action="close" style="background:#fff;color:#111827;border-radius:8px;padding:8px">✕</button>
      </header>
      <div style="padding:10px">
        <p style="font-size:12px;color:#475569;margin:4px 0 12px">Lịch sử chỉ lưu trên trình duyệt này. Sao chép tin để tự dán sang Telegram; phần mềm không tự gửi.</p>
        <p style="font-size:12px;color:#64748b;margin:0 0 8px">Tự lưu tối đa 24 giờ. Ngày cũ tự thu gọn; hết 24 giờ tự xóa trên thiết bị.</p>
        <div id="bluetoothPrintList"></div>

      </div></section>`;
    document.body.appendChild(backdrop);
    const selected = new Set();
    const expanded = new Set();
    let activeRegion = 'MN';
    let summaryMode = false;
    let customerMode = false;
    let summaryDay = currentDay();
    const copiedIds = new Set(read().filter(x=>x.copiedAt).map(x=>String(x.id)));
    let actionsOpen = false;
    let searchText = '';
    backdrop.querySelector('#bluetoothPrintSearch')?.addEventListener('input',e=>{searchText=e.target.value.toLocaleLowerCase('vi').trim();render();});
    const dayClosed = new Set();
    function notify(message) {
      const old=backdrop.querySelector('#tshPrintNotice'); if(old)old.remove();
      const el=document.createElement('div');
      el.id='tshPrintNotice';
      el.style.cssText='position:sticky;bottom:12px;z-index:15;margin:10px auto;max-width:550px;background:#172554;color:white;padding:13px;border-radius:10px;font-size:14px;box-shadow:0 5px 20px #0005';
      el.textContent=message;
      backdrop.querySelector('section')?.appendChild(el);
    }
    function askDelete(message) {
      return new Promise(resolve=>{
        const layer=document.createElement('div');
        layer.style.cssText='position:fixed;inset:0;z-index:320000;background:#0009;display:flex;align-items:center;justify-content:center;padding:20px';
        const panel=document.createElement('div');
        panel.style.cssText='background:white;color:#111827;border-radius:14px;padding:20px;max-width:350px;width:100%;box-sizing:border-box';
        const msg=document.createElement('p');msg.textContent=message;msg.style.cssText='font-size:16px;line-height:1.5;margin:0 0 18px';
        const controls=document.createElement('div');controls.style.cssText='display:flex;gap:10px';
        const cancel=document.createElement('button');cancel.type='button';cancel.textContent='HỦY';cancel.style.cssText='flex:1;padding:13px;background:#e2e8f0;border-radius:9px';
        const accept=document.createElement('button');accept.type='button';accept.textContent='XÁC NHẬN XÓA';accept.style.cssText='flex:1;padding:13px;background:#dc2626;color:white;border-radius:9px';
        function done(value){layer.remove();resolve(value);}
        cancel.addEventListener('click',e=>{e.stopPropagation();done(false)});
        accept.addEventListener('click',e=>{e.stopPropagation();done(true)});
        controls.append(cancel,accept);panel.append(msg,controls);layer.append(panel);backdrop.append(layer);
      });
    }
    function render() {
      const all = read(), entries = keep(all);
      if (all.length !== entries.length) write(entries);
      const list = backdrop.querySelector('#bluetoothPrintList');
      const regions = ['MN','MT','MB'];
      const rows = entries.filter(x=>((summaryMode || customerMode) ? dayKey(x)===summaryDay : region(x)===activeRegion) && (!searchText || [x.customer,x.raw,x.text,x.date,dayKey(x)].some(v=>String(v||'').toLocaleLowerCase('vi').includes(searchText)))).sort((x,y)=>stamp(y)-stamp(x));
      function combinedHtml(sourceRows) {
        const totals={MN:0,MT:0,MB:0,KHÁC:0};
        sourceRows.forEach(x=>{totals[region(x)]++;});
        const labels={MN:'MIỀN NAM',MT:'MIỀN TRUNG',MB:'MIỀN BẮC',KHÁC:'CHƯA RÕ MIỀN'};
        const regionCards=['MN','MT','MB','KHÁC'].filter(r=>sourceRows.some(x=>region(x)===r)).map(r=>{
          const items=sourceRows.filter(x=>region(x)===r).slice().sort((a,b)=>stamp(a)-stamp(b));
          const ids=items.map(x=>String(x.id));
          const copied=items.filter(x=>copiedIds.has(String(x.id)));
          const slipCards=items.map((x,index)=>'<div data-id="'+escape(x.id)+'" style="border:1px solid #e2e8f0;border-radius:8px;padding:8px;margin:6px 0;background:#fff"><small style="display:block;color:#64748b;margin-bottom:5px">Phôi '+(index+1)+'</small><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:170px;overflow:auto;background:#f1f5f9;padding:8px;border-radius:7px;font-size:12px">'+escape(cleanSlipText(x.raw||utils.message(x)))+'</pre></div>').join('');
          const deleteCopied=copied.length
            ?'<button type="button" data-action="delete-copied" data-ids="'+escape(copied.map(x=>x.id).join(','))+'" style="'+btn+'background:#fee2e2;color:#991b1b">🗑 Xóa đã copy ('+copied.length+')</button>'
            :'';
          return '<article data-region-card="'+r+'" style="border:1px solid #cbd5e1;border-radius:10px;background:#fff;padding:10px;margin:7px 0"><strong>'+labels[r]+'</strong><small style="display:block;color:#64748b;margin:4px 0">'+items.length+' phôi · '+(copied.length?'Đã copy '+copied.length+'/'+items.length:'Chưa copy')+'</small>'+slipCards+'<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px"><button type="button" data-action="copy-group-region" data-region="'+r+'" data-ids="'+escape(ids.join(','))+'" style="'+btn+'background:#dbeafe;color:#1e40af">📋 Copy '+labels[r]+'</button>'+deleteCopied+'<button type="button" data-action="edit-region" data-region="'+r+'" style="'+btn+'background:#fef3c7;color:#92400e">✏️ Sửa cả miền</button></div></article>';
        }).join('');
        const allIds=sourceRows.map(x=>String(x.id));
        const copyAll=allIds.length?'<button type="button" data-action="copy-group" data-ids="'+escape(allIds.join(','))+'" style="'+btn+'background:#bfdbfe;color:#1e3a8a;width:100%;margin:0 0 8px">📋 Copy tất cả phôi trong ngày</button>':'';
        return '<div style="display:flex;align-items:center;gap:8px;margin:3px 0 8px"><b style="flex:1">TỔNG KẾT NGÀY</b><input id="summaryDay" type="date" value="'+escape(summaryDay)+'" style="max-width:145px;padding:8px;border:1px solid #cbd5e1;border-radius:9px"></div><div style="font-size:12px;background:#eff6ff;color:#1e3a8a;padding:9px;border-radius:9px;margin-bottom:8px">MN: '+totals.MN+' phôi · MT: '+totals.MT+' phôi · MB: '+totals.MB+' phôi'+(totals.KHÁC?' · Chưa rõ: '+totals.KHÁC:'')+' · Tổng: '+sourceRows.length+'</div>'+copyAll+(regionCards||'<p style="padding:18px 12px;text-align:center;color:#64748b">Ngày này chưa có phôi đã lưu.</p>');
      }
      function customerHtml(sourceRows) {
        const groups=new Map();
        sourceRows.forEach(x=>{
          const customer=String(x.customer||x.customerName||x.name||'').trim()||('Chưa có tên · '+String(x.id||'').slice(0,6));
          const key=customer.toLocaleLowerCase('vi');
          if(!groups.has(key))groups.set(key,{customer,items:[],regions:new Set()});
          const g=groups.get(key);g.items.push(x);g.regions.add(region(x));
        });
        const labels={MN:'MN',MT:'MT',MB:'MB',KHÁC:'Chưa rõ miền'};
        const cards=[...groups.values()].sort((a,b)=>a.customer.localeCompare(b.customer,'vi')).map(g=>{
          const items=g.items.slice().sort((a,b)=>stamp(a)-stamp(b));
          const ids=items.map(x=>String(x.id));
          const preview=items.map(x=>String(cleanSlipText(x.raw||utils.message(x))||'').replace(/\\r\\n/g,'\n').replace(/\\n/g,'\n').replace(/\\r/g,'\n').trim()).filter(Boolean).join('\n\n');
          const regionText=[...g.regions].sort().map(r=>labels[r]||r).join(' + ');
          return '<article style="border:1px solid #cbd5e1;border-radius:11px;background:#fff;padding:11px;margin:8px 0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><strong style="flex:1">👤 '+escape(g.customer)+'</strong><button type="button" data-action="copy-customer" data-ids="'+escape(ids.join(','))+'" style="'+btn+'background:#2563eb;color:#fff;padding:10px 12px">📋 COPY PHƠI GỘP</button></div><small style="display:block;color:#64748b;margin:5px 0">'+items.length+' phơi · '+escape(regionText)+'</small><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;background:#f1f5f9;padding:9px;border-radius:8px;font-size:12px;margin:0">'+escape(preview)+'</pre></article>';
        }).join('');
        return '<div style="display:flex;align-items:center;gap:8px;margin:8px 0"><b style="flex:1">GỘP PHƠI THEO TÊN</b><input id="summaryDay" type="date" value="'+escape(summaryDay)+'" style="max-width:145px;padding:8px;border:1px solid #cbd5e1;border-radius:9px"></div><div style="font-size:12px;background:#f5f3ff;color:#5b21b6;padding:9px;border-radius:9px;margin-bottom:8px">Gom phơi MN, MT, MB cùng tên trong ngày đã chọn. Có '+groups.size+' khách · '+sourceRows.length+' phơi.</div>'+(cards||'<p style="padding:18px 12px;text-align:center;color:#64748b">Ngày này chưa có phơi đã lưu.</p>');
      }
      const days = [...new Set(rows.map(dayKey))].sort().reverse();
      const btn = 'border:0;border-radius:8px;padding:10px 5px;font-size:13px;font-weight:700;min-height:40px;';
      list.innerHTML =
        '<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-bottom:10px">'+regions.map(reg=>
          '<button type="button" data-action="region" data-region="'+reg+'" style="'+btn+'background:'+(reg===activeRegion?'#1d4ed8':'#e2e8f0')+';color:'+(reg===activeRegion?'#fff':'#334155')+'">'+reg+' ('+entries.filter(x=>region(x)===reg).length+')</button>'
        ).join('')+'<button type="button" data-action="summary" style="'+btn+'background:'+(summaryMode?'#1d4ed8':'#e2e8f0')+';color:'+(summaryMode?'#fff':'#334155')+'">📊 GỘP 3 ĐÀI</button></div>'+
        '<button type="button" data-action="customer-summary" style="'+btn+'width:100%;margin:-3px 0 10px;background:'+(customerMode?'#ede9fe':'#f1f5f9')+';color:#5b21b6">👤 GỘP THEO TÊN KHÁCH</button>'+
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px"><span style="font-size:12px;color:#166534">☁ Sao lưu đám mây</span><button type="button" data-action="sync-now" style="'+btn+'background:#dbeafe;color:#1e40af;padding:8px 12px">↻ ĐỒNG BỘ NGAY</button></div>'+        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px"><span style="font-size:12px;color:#475569">'+selected.size+' tin đã chọn · Lưu 24 giờ</span><button type="button" data-action="toggle-actions" style="'+btn+'background:#dbeafe;color:#1e40af;padding:8px 12px">'+(actionsOpen?'✕':'•••')+'</button></div>'+
        (actionsOpen?'<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-bottom:10px">'+
          '<button data-action="select-region" style="'+btn+'background:#dbeafe">☑ Chọn tất cả</button>'+
          '<button data-action="unselect-region" style="'+btn+'background:#e2e8f0">Bỏ chọn</button>'+
          '<button data-action="copy-region" style="'+btn+'background:#dbeafe;color:#1e40af">📋 Copy tất cả</button>'+
          '<button data-action="copy-selected" style="'+btn+'background:#bfdbfe;color:#1e3a8a">📋 Copy đã chọn</button>'+
          '<button data-action="delete-selected" style="'+btn+'background:#ffedd5;color:#9a3412">🗑 Xóa đã chọn</button>'+
          '<button data-action="delete-region" style="'+btn+'background:#fee2e2;color:#991b1b">🗑 Xóa tất cả</button></div>':'')+
        (customerMode ? customerHtml(rows) : summaryMode ? combinedHtml(rows) : days.length?days.map(day=>{
          const group=rows.filter(x=>dayKey(x)===day);
          const key=activeRegion+'-'+day;
          const closed=dayClosed.has(key)||day!==currentDay()&&!expanded.has(key);
          return '<div style="margin-bottom:9px"><button type="button" data-action="toggle-day" data-key="'+key+'" style="'+btn+'width:100%;text-align:left;background:#e0e7ff;color:#1e3a8a;padding:10px"> '+(closed?'▸':'▾')+' '+day.split('-').reverse().join('/')+' ('+group.length+' phơi)</button>'+
            (closed?'':group.map(item=>'<article data-id="'+escape(item.id)+'" style="border:1px solid #cbd5e1;border-radius:10px;background:#fff;padding:10px;margin-top:7px">'+
              '<label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" data-select-id="'+escape(item.id)+'" '+(selected.has(String(item.id))?'checked':'')+' style="width:19px;height:19px;flex:none"><strong>'+escape(item.customer||'Phơi')+'</strong></label>'+
              '<small style="display:block;color:#64748b;margin:4px 0">'+(item.printStatus==='saved_no_print'?'Đã lưu · chưa in':item.printStatus==='sent'?'Đã gửi lệnh':'Đã xác nhận in')+' ×'+(Number(item.printCount)||1)+'</small>'+
              '<pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:130px;overflow:auto;background:#f1f5f9;padding:9px;border-radius:8px;font-size:12px">'+escape(item.raw||utils.message(item))+'</pre>'+
              '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px">'+
              '<button type="button" data-action="edit" style="'+btn+'background:#fef3c7;color:#92400e">✏️ Sửa</button>'+
              '<button type="button" data-action="copy" style="'+btn+'background:#dbeafe;color:#1e40af">📋 Copy</button>'+
              '<button type="button" data-action="print" style="'+btn+'background:#dcfce7;color:#166534">🖨 In lại</button>'+
              '<button type="button" data-action="delete" style="'+btn+'background:#fee2e2;color:#991b1b">🗑 Xóa</button></div></article>').join(''))+'</div>';
        }).join(''):'<p style="padding:18px 12px;text-align:center;color:#64748b">'+(searchText?'Không tìm thấy phơi phù hợp.':'Chưa có phơi '+activeRegion+'.')+'</p>');
    }
    backdrop.querySelector('section')?.addEventListener('change',event=>{if(event.target?.id==='summaryDay'){summaryDay=event.target.value||currentDay();render();}});
    backdrop.addEventListener('click', async event => {
      const button = event.target.closest('[data-action]');
      if (!button || !backdrop.contains(button)) return;
      event.preventDefault();
      event.stopPropagation();
      const action = button.dataset.action;
      if (action === 'close') { backdrop.remove(); return; }
      const id = button.closest('[data-id]')?.dataset.id;
      const entries = keep(read());
      const item = entries.find(row => String(row.id) === id);
      try {
        if (action === 'sync-now') {
          const control=root.CuncunRecentPhoiBootstrap;
          const setup=root.CuncunRecentPhoiControl;
          if(!control||typeof control.syncNow!=='function'||!setup||typeof setup.enable!=='function') {
            notify('Đồng bộ chưa sẵn sàng. Hãy tải lại trang.'); return;
          }
          button.disabled=true;
          button.textContent='ĐANG ĐỒNG BỘ...';
          try {
            if(!control.active()) await setup.enable();
            else await control.syncNow();
            render();
            notify('Đã đồng bộ thủ công. Tự động đồng bộ đang tắt.');
          } finally { setup.disable(); button.disabled=false; button.textContent='↻ ĐỒNG BỘ NGAY'; }
        } else if (action === 'region') {
          summaryMode=false; customerMode=false; activeRegion=button.dataset.region; render();
        } else if (action === 'summary') {
          summaryMode=true; customerMode=false; render();
        } else if (action === 'customer-summary') {
          summaryMode=false; customerMode=true; render();
        } else if (action === 'copy-group' || action === 'copy-group-region' || action === 'copy-customer') {
          const ids=(button.dataset.ids||'').split(',');const targets=entries.filter(x=>ids.includes(String(x.id))).sort((a,b)=>stamp(a)-stamp(b));
          if(!targets.length){notify('Nhóm này không còn tin để sao chép.');return;}
          await copyToClipboard(targets.map(x=>String(cleanSlipText(x.raw||utils.message(x))||'').replace(/\\r\\n/g,'\n').replace(/\\n/g,'\n').replace(/\\r/g,'\n').trim()).filter(Boolean).join('\n\n'));
          targets.forEach(x=>{copiedIds.add(String(x.id));x.copiedAt=Date.now()});write(entries);render();notify(action==='copy-customer'?'Đã sao chép phơi của khách.':'Đã sao chép '+targets.length+' tin'+(button.dataset.region?' '+button.dataset.region:'')+'.');
        } else if (action === 'delete-copied') {
          const ids=(button.dataset.ids||'').split(',');const targets=entries.filter(x=>ids.includes(String(x.id))&&copiedIds.has(String(x.id)));
          if(!targets.length)return;
          if(!await askDelete('Xóa '+targets.length+' tin đã sao chép? Không thể hoàn tác.'))return;
          const remove=new Set(targets.map(x=>String(x.id)));write(entries.filter(x=>!remove.has(String(x.id))));markDeleted([...remove]);targets.forEach(x=>{copiedIds.delete(String(x.id));selected.delete(String(x.id))});render();notify('Đã xóa '+targets.length+' tin đã sao chép.');
        } else if (action === 'toggle-actions') {
          actionsOpen=!actionsOpen; render();
        } else if (action === 'toggle-day') {
          const key=button.dataset.key;
          if(dayClosed.has(key)){dayClosed.delete(key);expanded.add(key);}
          else if(expanded.has(key)){expanded.delete(key);dayClosed.add(key);}
          else if(key.endsWith(currentDay()))dayClosed.add(key);
          else expanded.add(key);
          render();
        } else if (action === 'select-region') {
          entries.filter(x=>region(x)===activeRegion).forEach(x=>selected.add(String(x.id)));render();
        } else if (action === 'unselect-region') {
          entries.filter(x=>region(x)===activeRegion).forEach(x=>selected.delete(String(x.id)));render();
        } else if (action === 'copy-region' || action === 'copy-selected') {
          const rows=entries.filter(x=>region(x)===activeRegion&&(action==='copy-region'||selected.has(String(x.id)))).sort((a,b)=>stamp(a)-stamp(b));
          if(!rows.length){notify('Không có tin nào để sao chép.');return;}
          await copyToClipboard(rows.map(x=>cleanSlipText(x.raw||utils.message(x))).join('\n\n'));
          alert('Đã sao chép '+rows.length+' tin '+activeRegion+'.');
        } else if (action === 'delete-region' || action === 'delete-selected') {
          const targets=entries.filter(x=>region(x)===activeRegion&&(action==='delete-region'||selected.has(String(x.id))));
          if(!targets.length)return;
          if(!await askDelete('Xóa '+targets.length+' phơi '+activeRegion+'? Không thể hoàn tác.'))return;
          const ids=new Set(targets.map(x=>String(x.id)));
          write(entries.filter(x=>!ids.has(String(x.id))));
          markDeleted([...ids]);
          ids.forEach(id=>selected.delete(id));render();
        } else if (action === 'edit-region') {
          const regionCode=button.dataset.region;
          const card=backdrop.querySelector('[data-region-card="'+regionCode+'"]');
          if(!card)return;
          const slips=[...card.querySelectorAll('[data-id]')];
          slips.forEach(slip=>{
            const row=entries.find(x=>String(x.id)===String(slip.dataset.id));
            const pre=slip.querySelector('pre');
            if(!row||!pre)return;
            const editor=document.createElement('textarea');
            editor.setAttribute('aria-label','Sửa nội dung phôi');
            editor.style.cssText='width:100%;min-height:120px;font-size:16px;padding:10px;border:2px solid #2563eb;border-radius:8px;box-sizing:border-box';
            editor.value=cleanSlipText(row.raw||utils.message(row));
            pre.replaceWith(editor);
          });
          const actions=button.parentElement;
          if(actions)actions.innerHTML='<button type="button" data-action="save-region" data-region="'+regionCode+'" style="padding:12px;background:#16a34a;color:white;border-radius:8px;font-weight:800">💾 Lưu sửa</button><button type="button" data-action="cancel-region-edit" style="padding:12px;background:#e2e8f0;border-radius:8px">Hủy</button>';
        } else if (action === 'save-region') {
          const regionCode=button.dataset.region;
          const card=backdrop.querySelector('[data-region-card="'+regionCode+'"]');
          const slips=[...(card?.querySelectorAll('[data-id]')||[])];
          if(!slips.length)return;
          const updates=[];
          for(const slip of slips){
            const value=cleanSlipText(slip.querySelector('textarea')?.value||'').trim();
            if(!value){notify('Nội dung phôi không được để trống.');return;}
            const row=entries.find(x=>String(x.id)===String(slip.dataset.id));
            if(row)updates.push({row,value});
          }
          updates.forEach(({row,value})=>{row.raw=value;row.editedAt=Date.now();});
          write(entries);render();
          notify('Đã lưu sửa '+updates.length+' phôi '+(regionCode==='MN'?'Miền Nam':regionCode==='MT'?'Miền Trung':regionCode==='MB'?'Miền Bắc':'chưa rõ miền')+'.');
        } else if (action === 'cancel-region-edit') {
          render();
        } else if (action === 'edit' && item) {
          const article=button.closest('[data-id]');
          const pre=article?.querySelector('pre');
          if(!pre)return;
          const editor=document.createElement('textarea');
          editor.setAttribute('aria-label','Sửa nội dung phơi');
          editor.style.cssText='width:100%;min-height:140px;font-size:16px;padding:10px;border:2px solid #2563eb;border-radius:8px;box-sizing:border-box';
          editor.value=String(item.raw||item.text||'');
          pre.replaceWith(editor);
          const controls=article.querySelector('div[style*="display:grid"]');
          if(controls)controls.innerHTML='<button type="button" data-action="save-edit" style="padding:12px;background:#16a34a;color:white;border-radius:8px">💾 Lưu sửa</button><button type="button" data-action="cancel-edit" style="padding:12px;background:#e2e8f0;border-radius:8px">Hủy</button>';
          editor.focus();
        } else if (action === 'save-edit' && item) {
          const value=button.closest('[data-id]')?.querySelector('textarea')?.value.trim();
          if(!value){notify('Nội dung không được để trống.');return;}
          item.raw=value;item.text=value;item.editedAt=Date.now();
          write(entries);render();
          notify('Đã lưu nội dung sửa. Không tự in lại.');
        } else if (action === 'cancel-edit') {
          render();
        } else if (action === 'copy-all') {
          if (!entries.length) { alert('Chưa có phơi đã in để sao chép.'); return; }
          await copyToClipboard(utils.combined(entries.slice().sort((a,b) => (b.lastPrintedAt || 0) - (a.lastPrintedAt || 0))));
          alert('Đã sao chép toàn bộ ' + entries.length + ' tin. Mở Telegram và DÁN.');
        } else if (action === 'copy' && item) {
          await copyToClipboard(utils.message(item));
          notify('Đã sao chép tin này. Mở Telegram và DÁN.');
        } else if (action === 'delete' && item) {
          if (!await askDelete('Xóa riêng phơi này khỏi lịch sử trên iPhone? Không thể hoàn tác.')) return;
          write(entries.filter(row => String(row.id) !== id)); markDeleted([id]); render();
        } else if (action === 'delete-all') {
          if (!entries.length) return;
          if (!await askDelete('XÓA TOÀN BỘ ' + entries.length + ' phơi đã in? Không thể hoàn tác.')) return;
          markDeleted(entries.map(row=>String(row.id))); write([]); render();
        } else if (action === 'print' && item) {
          const receipt = String(item.text || utils.message(item));
          if (root.TSHNativePrintBridge?.available()) {
            // Reprint using the same iPhone -> Wi-Fi printer transport as IN TRUC TIEP.
            const result = await root.TSHNativePrintBridge.send(receipt);
            if (!result?.sent) throw Error('Máy in chưa xác nhận đã nhận lệnh.');
            item.printCount = (Number(item.printCount) || 1) + 1;
            item.lastPrintedAt = Date.now();
            item.printStatus = 'sent';
            write(entries); render();
            notify('Đã gửi lệnh IN LẠI. Hãy kiểm tra giấy in.');
          } else {
            // Browser-only fallback; do not claim the share sheet has printed.
            if (!root.TSHIOSSharePhoi) throw Error('Chưa sẵn sàng in.');
            await root.TSHIOSSharePhoi.share(receipt);
            if (confirm('Phiếu đã in ra giấy đầy đủ chưa? Chỉ bấm OK nếu đã in xong.')) {
              item.printCount = (Number(item.printCount) || 1) + 1;
              item.lastPrintedAt = Date.now();
              item.printStatus = 'confirmed';
              write(entries); render();
            }
          }
        }
      } catch (error) {
        if (error?.name !== 'AbortError') notify('Không thực hiện được: ' + (error?.message || String(error)));
      }
    });
    backdrop.addEventListener('change',event=>{
      const id=event.target?.dataset?.selectId;
      if(!id)return;
      if(event.target.checked)selected.add(id);else selected.delete(id);
      const label=backdrop.querySelector('[data-action="toggle-actions"]')?.previousElementSibling;
      if(label)label.textContent=selected.size+' tin đã chọn · Lưu 24 giờ';
    });
    // Prevent global calculator click handlers from intercepting manager controls.
    backdrop.addEventListener('click',event=>event.stopPropagation());
    render();
  }
  root.TSHBluetoothPrintManager = {open};
  document.addEventListener('click', event => {
    if (event.target.closest('#openBluetoothPrintManager')) {event.preventDefault(); open();}
  });
})(typeof window !== 'undefined' ? window : null);
