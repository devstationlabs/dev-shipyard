// The wallet DevStation puts inside Remix.
//
// DevStation serves Remix's own page with this script first in <head> (see
// host.server.ts). It runs in Remix's window, on the Remix origin, and adds a
// wallet called "DevStation Wallet" that Remix lists under Deploy & run →
// Environment → Browser Extension, announced the standard way (EIP-6963) so it
// sits beside any extension wallet instead of replacing it.
//
// The wallet holds nothing. Every request goes by postMessage to the console
// page around Remix, which answers it with the DevStation wallet: reads from
// QIE's RPC, and anything that signs only after the person approves it on
// DevStation's approval screen (lib/remix-ide/rpc.ts).
//
// Both directions check origin and source: requests go only to an allowed
// console origin, answers are accepted only from that window at that origin.
// Each load of the script has its own random session id, sent with every
// request and required on every answer: request ids restart at 1 when Remix
// reloads, and an answer meant for the previous page must not settle a new
// request. When the console's origin cannot be read from the page (no
// ancestorOrigins in Firefox, no referrer), the script learns it from the
// console's first message, accepted only from the parent window and only from
// an allowed origin, and holds requests until then.
// Two things apply whether or not Remix is inside the console: phones and
// tablets get the IDE rather than Remix's "not supported on mobile" page (the
// flag Remix itself keeps for "Go to Remix anyway"), and QIE's networks carry
// their own names. Otherwise, opened on its own, the script does nothing and
// Remix is plain Remix.

import { SUPPORTED_CHAINS } from "@/lib/chains";

export const BRIDGE_REQUEST = "devstation-remix-rpc";
export const BRIDGE_RESULT = "devstation-remix-result";
export const BRIDGE_EVENT = "devstation-remix-event";
/** Sent by the script once installed, and again when the console says hello:
 *  the console knows Remix loaded and the wallet is reachable. */
export const BRIDGE_READY = "devstation-remix-ready";

/** How long a request waits for the console before failing as disconnected.
 *  Signing waits for a person to read the approval screen. */
export const READ_TIMEOUT_MS = 60_000;
export const SIGN_TIMEOUT_MS = 15 * 60_000;
const SIGNING_METHODS = [
  "eth_sendTransaction",
  "personal_sign",
  "eth_signTypedData_v4",
  "eth_signTypedData_v3",
  "eth_requestAccounts",
  "wallet_requestPermissions",
  "wallet_switchEthereumChain",
  "wallet_addEthereumChain",
];

/** Remix's own verifier (its Contract Verification plugin, which runs on the
 *  same origin) verifies right after a deploy on every verifier with an API
 *  URL for the chain. QIE runs Blockscout, so QIE's explorers are filled in
 *  for 1983 and 1990; Sourcify does not support QIE, so it is switched off
 *  there instead of failing on every deploy. Only chains the person has not
 *  configured themselves are set. */
export function qieVerifierSettings(): Record<string, unknown> {
  return Object.fromEntries(
    SUPPORTED_CHAINS.map((c) => [
      String(c.id),
      {
        verifiers: {
          Blockscout: { apiUrl: (c.blockExplorers?.default.url ?? "").replace(/\/$/, "") },
          Sourcify: { apiUrl: "" },
        },
      },
    ]),
  );
}

/** Stable across loads, so Remix recognises the same wallet each time. */
export const DEVSTATION_WALLET_UUID = "6f1c3a57-9d0e-4b5e-a7a8-6e2f0d5c3b91";
export const DEVSTATION_WALLET_RDNS = "online.devstation.wallet";

const ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#191919"/><path d="M20 14h14c9.4 0 16 7 16 18s-6.6 18-16 18H20z" fill="none" stroke="#f7931a" stroke-width="6"/><path d="M27 25h6c4 0 7 3 7 7s-3 7-7 7h-6z" fill="#f7931a"/></svg>',
  );

/** QIE's networks as chainid.network lists chains. Remix names networks from
 *  that list, which has chain 1983 under another project's name ("Krown")
 *  and no 1990 at all; the script corrects Remix's copy of it so Remix says
 *  QIE Testnet / QIE Mainnet and QIE. */
export function qieChainEntries() {
  return SUPPORTED_CHAINS.map((c) => ({
    name: c.name,
    chain: "QIE",
    chainId: c.id,
    networkId: c.id,
    shortName: c.testnet ? "qie-testnet" : "qie",
    nativeCurrency: c.nativeCurrency,
    rpc: [...c.rpcUrls.default.http],
    explorers: [
      {
        name: c.blockExplorers?.default.name ?? "QIE Explorer",
        url: c.blockExplorers?.default.url ?? "",
        standard: "EIP3091",
      },
    ],
    infoURL: "https://qie.digital",
  }));
}

/** The script, as text for an inline <script>. `parents` are the console
 *  origins allowed to answer it. */
export function bridgeScript(parents: string[]): string {
  const config = JSON.stringify({
    parents,
    // Opened on its own (not inside the console), the Remix host sends people
    // to the console's Remix page: Remix runs there with the DevStation
    // wallet, which this origin never holds.
    home: parents[0] ? `${parents[0]}/launchkit/remix` : "",
    request: BRIDGE_REQUEST,
    result: BRIDGE_RESULT,
    event: BRIDGE_EVENT,
    ready: BRIDGE_READY,
    readMs: READ_TIMEOUT_MS,
    signMs: SIGN_TIMEOUT_MS,
    signing: SIGNING_METHODS,
    verify: qieVerifierSettings(),
    chains: qieChainEntries(),
    info: {
      uuid: DEVSTATION_WALLET_UUID,
      name: "DevStation Wallet",
      icon: ICON,
      rdns: DEVSTATION_WALLET_RDNS,
    },
  })
    // Safe inside <script>: no "</script>", no HTML comment openers.
    .replace(/</g, "\\u003c");
  return `(function(){"use strict";
var C=${config};
try{window.localStorage.setItem("remix.nomobileredirect","true");}catch(e){}
try{var VK="contract-verification:settings";var vs=JSON.parse(window.localStorage.getItem(VK)||"null")||{chains:{}};if(!vs.chains||typeof vs.chains!=="object")vs.chains={};var changed=false;for(var cid in C.verify){if(!vs.chains[cid]){vs.chains[cid]=C.verify[cid];changed=true;}}if(changed)window.localStorage.setItem(VK,JSON.stringify(vs));}catch(e){}
var QIE_IDS=C.chains.map(function(c){return c.chainId;});
function withQie(list){if(!Array.isArray(list))return list;return list.filter(function(c){return !c||QIE_IDS.indexOf(c.chainId)<0;}).concat(C.chains);}
var CHAIN_LIST=new RegExp("^https://chainid[.]network/chains(_mini)?[.]json");
if(typeof window.fetch==="function"){var origFetch=window.fetch;window.fetch=function(input,init){
var url=typeof input==="string"?input:(input&&input.url)||String(input||"");
if(!CHAIN_LIST.test(url))return origFetch.apply(this,arguments);
return origFetch.apply(this,arguments).then(function(res){return res.clone().json().then(function(list){
return new Response(JSON.stringify(withQie(list)),{status:res.status,statusText:res.statusText,headers:{"content-type":"application/json"}});
},function(){return res;});});};}
if(window.XMLHttpRequest&&window.XMLHttpRequest.prototype){var XP=window.XMLHttpRequest.prototype,origOpen=XP.open;XP.open=function(m,u){try{this.__dsChains=CHAIN_LIST.test(String(u));}catch(e){}return origOpen.apply(this,arguments);};
var desc=Object.getOwnPropertyDescriptor(XP,"responseText"),rdesc=Object.getOwnPropertyDescriptor(XP,"response");
function patched(x,raw){if(!x.__dsChains||x.readyState!==4)return raw;try{var v=typeof raw==="string"?JSON.parse(raw):raw;var out=withQie(v);return typeof raw==="string"?JSON.stringify(out):out;}catch(e){return raw;}}
if(desc&&desc.get)Object.defineProperty(XP,"responseText",{configurable:true,get:function(){return patched(this,desc.get.call(this));}});
if(rdesc&&rdesc.get)Object.defineProperty(XP,"response",{configurable:true,get:function(){var r=rdesc.get.call(this);return (this.responseType===""||this.responseType==="text"||this.responseType==="json")?patched(this,r):r;}});}
if(window.parent===window){try{var L=window.location;if(C.home&&L&&typeof L.replace==="function"&&C.parents.indexOf(L.origin)<0)L.replace(C.home);}catch(e){}return;}
var parent=null;
try{var a=window.location.ancestorOrigins;if(a&&a.length){parent=C.parents.indexOf(a[0])>=0?a[0]:null;if(!parent)return;}}catch(e){}
if(!parent){try{var r=document.referrer?new URL(document.referrer).origin:"";if(C.parents.indexOf(r)>=0)parent=r;}catch(e){}}
if(!parent&&C.parents.length===1)parent=C.parents[0];
var S="";try{var rb=new Uint8Array(16);window.crypto.getRandomValues(rb);for(var bi=0;bi<rb.length;bi++)S+=("0"+rb[bi].toString(16)).slice(-2);}catch(e){S=String(Math.random()).slice(2)+String(Date.now());}
var seq=0,pending={},listeners={},queued=[];
function send(msg){if(parent){window.parent.postMessage(msg,parent);}else{queued.push(msg);}}
function emit(name,arg){var l=(listeners[name]||[]).slice();for(var i=0;i<l.length;i++){try{l[i](arg);}catch(e){}}}
window.addEventListener("message",function(e){
if(e.source!==window.parent)return;
if(!parent&&C.parents.indexOf(e.origin)>=0){parent=e.origin;var q=queued.splice(0);for(var qi=0;qi<q.length;qi++)window.parent.postMessage(q[qi],parent);}
if(e.origin!==parent)return;
var m=e.data;if(!m||typeof m!=="object")return;
if(m.type===C.result&&m.session===S&&typeof m.id==="number"&&pending[m.id]){
var p=pending[m.id];delete pending[m.id];
if(m.error){var err=new Error(String(m.error.message||"Request failed"));err.code=m.error.code;if(m.error.data!==undefined)err.data=m.error.data;p.reject(err);}
else p.resolve(m.result);
}else if(m.type===C.event&&typeof m.name==="string"){
if(m.name==="hello"){ready();return;}
if(m.name==="accountsChanged"||m.name==="chainChanged"||m.name==="connect"||m.name==="disconnect")emit(m.name,m.data);
}
});
var provider={
isDevStation:true,
request:function(args){
if(!args||typeof args.method!=="string")return Promise.reject(Object.assign(new Error("Invalid request"),{code:-32600}));
return new Promise(function(resolve,reject){
var id=++seq;
var ms=C.signing.indexOf(args.method)>=0?C.signMs:C.readMs;
var timer=setTimeout(function(){if(pending[id]){delete pending[id];reject(Object.assign(new Error("DevStation did not answer. Reload the Remix IDE page in DevStation."),{code:4900}));}},ms);
pending[id]={resolve:function(v){clearTimeout(timer);resolve(v);},reject:function(e){clearTimeout(timer);reject(e);}};
var params=args.params;
try{params=params===undefined?undefined:JSON.parse(JSON.stringify(params));}catch(e){delete pending[id];reject(Object.assign(new Error("Parameters cannot be sent"),{code:-32602}));return;}
send({type:C.request,session:S,id:id,method:args.method,params:params});
});
},
on:function(name,fn){(listeners[name]=listeners[name]||[]).push(fn);return provider;},
removeListener:function(name,fn){listeners[name]=(listeners[name]||[]).filter(function(f){return f!==fn;});return provider;}
};
provider.off=provider.removeListener;
var detail=Object.freeze({info:Object.freeze(C.info),provider:provider});
function announce(){window.dispatchEvent(new CustomEvent("eip6963:announceProvider",{detail:detail}));}
window.addEventListener("eip6963:requestProvider",announce);
announce();
function ready(){var to=parent?[parent]:C.parents;for(var ri=0;ri<to.length;ri++){try{window.parent.postMessage({type:C.ready,session:S},to[ri]);}catch(e){}}}
ready();
})();`;
}
