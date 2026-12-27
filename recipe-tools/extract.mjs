#!/usr/bin/env node
// Recipe sources contain untrusted text. Extract ingredient evidence only.
// This process is independent of the authenticated Wolt client, never uses
// browser cookies, never downloads video/audio and never writes a shopping cart.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseRecipe } from "../mcp/lib/recipe.js";
import { publicUrl, fetchPublic } from "./public-fetch.mjs";
const lines = a=>a.flatMap(g=>typeof g==="string"?[g]:(g?.items||[]).map(i=>typeof i==="string"?i:i?.value).filter(Boolean));
export async function fromHtml(html,url){
  publicUrl(url);
  if(typeof html!=="string"||html.length>3000000) throw new Error("HTML limit exceeded");
  const original=parseRecipe(html);
  if(original?.ingredients.length)return {source:url,method:"Schema.org recipeIngredient",title:original.title,yield:original.yields??null,ingredients:original.ingredients,needsReview:true};
  return {source:url,method:"structured extraction",ingredients:[],needsReview:true,note:"No recognized Recipe JSON-LD. Read visible recipe content manually; no ingredient quantities inferred."};
}
export function fromVideoText({url,title=null,description="",transcript=""}){
  publicUrl(url);
  // Preserve provenance and dimensions. Never assume a cooking instruction
  // ("bake 20 min") is an ingredient. The assistant must validate against
  // source text before conversion into purchase quantities.
  const text=[description,transcript].filter(Boolean).join("\n");
  const candidates=[...new Set(text.split(/\r?\n/).map(x=>x.trim()).filter(x=>/^(?:[-•*]\s*)?\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|buc|linguri|lingurițe|cups?|tbsp|tsp)\b/i.test(x)&&x.length<180))].slice(0,60);
  return {source:url,method:"public description/caption evidence",title,ingredientCandidates:candidates,hasDescription:!!description,hasTranscript:!!transcript,needsReview:true,note:"Candidates are not complete ingredients; verify spoken quantities and servings. If transcript/description is unavailable, ask rather than guess."};
}
export async function fromUrl(raw){
  const u=publicUrl(raw);
  if(/(^|\.)youtube\.com$/.test(u.hostname)||u.hostname==="youtu.be"){
    return {source:u.href,method:"YouTube visible description and Show transcript",transcriptHelp:"https://support.google.com/youtube/answer/15930243",needsTranscript:true,ingredients:[],needsReview:true};
  }
  if(/(^|\.)tiktok\.com$/.test(u.hostname)){
    if(!/^\/@[^/]+\/video\/\d+$/.test(u.pathname))return {source:u.href,method:"Resolve public TikTok video URL in the browser",needsTranscript:true,ingredients:[],needsReview:true};
    // Official public oEmbed API only; do not fetch embedded media.
    const dest=new URL("https://www.tiktok.com/oembed");
    dest.searchParams.set("url",u.origin+u.pathname);
    const q=await fetchPublic(dest.href,{limit:500000,accept:"application/json"});
    const j=JSON.parse(q.body);
    return fromVideoText({url:u.href,title:j.title??null,description:j.title??""});
  }
  const r=await fetchPublic(u.href);
  return fromHtml(r.body,r.url);
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    if(process.env.WOLT_BEARER_TOKEN||process.env.WOLT_REFRESH_TOKEN||process.env.WOLT_KEYCHAIN_HELPER)throw new Error("Use a separate public recipe process without Wolt authentication variables");
    const a=JSON.parse(readFileSync(0,"utf8"));
    const v=a.html?await fromHtml(a.html,a.url):a.description||a.transcript?fromVideoText(a):await fromUrl(a.url);
    console.log(JSON.stringify(v));
  }catch(e){console.log(JSON.stringify({needsReview:true,error:e.message}));process.exitCode=1;}
}
