import { request } from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
export function publicIPv4(ip){
  const n=ip.split(".").map(Number);
  if(n.length!==4||n.some(x=>!Number.isInteger(x)||x<0||x>255))return false;
  const [a,b,c]=n;
  return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a===192&&b===0||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
export function publicUrl(raw) {
  const u=new URL(raw);
  if(u.protocol!=="https:"||u.port||u.username||u.password||isIP(u.hostname)||
    !u.hostname.includes(".")||/\.(?:local|localhost|internal|test|invalid)$/i.test(u.hostname))throw new Error("Provide a public HTTPS source URL");
  u.hash="";
  return u;
}
export async function fetchPublic(raw,{limit=3000000,redirects=2,accept="text/html"}={}){
  const u=publicUrl(raw);
  const addresses=(await lookup(u.hostname,{family:4,all:true})).map(x=>x.address);
  if(!addresses.length||addresses.some(ip=>!publicIPv4(ip)))throw new Error("Non-public network destination rejected");
  // Pin DNS result to prevent redirect/rebinding to private IP. Standard TLS
  // certificate validation and SNI still use the original hostname.
  const result=await new Promise((resolve,reject)=>{
    const req=request(u,{method:"GET",family:4,lookup:(_host,opts,cb)=>opts?.all?cb(null,[{address:addresses[0],family:4}]):cb(null,addresses[0],4),
      headers:{"Accept":accept,"Accept-Encoding":"identity","User-Agent":"PublicRecipeImport/1.0"},timeout:15000},res=>{
      if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){res.resume();resolve({redirect:res.headers.location});return;}
      if(res.statusCode!==200){res.resume();reject(new Error(`Source returned HTTP ${res.statusCode}; no automatic retry`));return;}
      const type=String(res.headers["content-type"]||"");
      if(!/^(?:text\/html|application\/xhtml\+xml|application\/json)(?:;|$)/i.test(type)){
        res.destroy();reject(new Error("Source is not recipe HTML or metadata JSON"));return;
      }
      if(res.headers["content-encoding"]&&res.headers["content-encoding"]!=="identity"){res.destroy();reject(new Error("Unsupported compressed response"));return;}
      let total=0,parts=[];res.on("data",b=>{total+=b.length;if(total>limit){res.destroy();reject(new Error("Source exceeds size limit"));}else parts.push(b);});
      res.on("end",()=>resolve({body:Buffer.concat(parts).toString("utf8"),url:u.href,type}));
      res.on("error",reject);
    });
    req.on("timeout",()=>req.destroy(new Error("Source timed out")));req.on("error",reject);req.end();
  });
  if(result.redirect){if(redirects<=0)throw new Error("Too many redirects");return fetchPublic(new URL(result.redirect,u).href,{limit,redirects:redirects-1,accept});}
  return result;
}
