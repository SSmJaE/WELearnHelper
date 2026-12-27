'use strict';
(async()=>{
 const status=document.getElementById('status'),input=document.getElementById('token');
 const config=await chrome.runtime.sendMessage({type:'backendConfig'});
 if(!config?.api||!config?.secretKey){status.textContent='无法读取后端配置';return;}
 const stored=await chrome.storage.local.get(config.secretKey);status.textContent=stored[config.secretKey]?'已保存令牌，原文不显示。':'';
 document.getElementById('save').onclick=async()=>{try{
  const url=new URL(config.api),value=input.value.trim();
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw Error('访问令牌只能用于 HTTPS 或本机后端');
  if(!/^wh_[A-Za-z0-9_-]{43}$/.test(value))throw Error('令牌格式不正确');
  await chrome.storage.local.set({[config.secretKey]:value});input.value='';status.textContent='已保存。';
 }catch(e){status.textContent=e.message;}};
 document.getElementById('clear').onclick=async()=>{await chrome.storage.local.remove(config.secretKey);input.value='';status.textContent='已清除。';};
})();
