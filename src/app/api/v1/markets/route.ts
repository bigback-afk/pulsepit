import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { fetchDexScreenerFeed, isDexScreenerConfigured } from '@/lib/dexscreener';
export const runtime='nodejs';
const globalRate=globalThis as typeof globalThis & {__pulsepitKeyRate?:Map<number,{window:number;count:number}>};
const rate=globalRate.__pulsepitKeyRate??(globalRate.__pulsepitKeyRate=new Map());
export async function GET(req:NextRequest){
 const header=req.headers.get('authorization')||'';const key=header.replace(/^Bearer\s+/i,'').trim();if(!key.startsWith('pp_live_'))return NextResponse.json({error:'api_key_required'},{status:401});
 const keyHash=createHash('sha256').update(key).digest('hex');const row=await prisma.developerApiKey.findUnique({where:{keyHash}});if(!row||row.revokedAt||!JSON.parse(row.scopesJson).includes('market:read'))return NextResponse.json({error:'invalid_or_revoked_api_key'},{status:401});
 const now=Date.now();const current=rate.get(row.id);if(!current||now-current.window>=60000)rate.set(row.id,{window:now,count:1});else if(current.count>=row.rateLimit)return NextResponse.json({error:'rate_limit_exceeded'},{status:429});else current.count++;
 await prisma.developerApiKey.update({where:{id:row.id},data:{lastUsedAt:new Date()}});
 const params=req.nextUrl.searchParams;
 if(isDexScreenerConfigured()){try{const data=await fetchDexScreenerFeed({query:params.get('q')||undefined,chain:params.get('chain')||'all',view:(params.get('view')||'trending') as any,timeframe:(params.get('timeframe')||'h24') as any,limit:Math.min(100,Number(params.get('limit')||50))});return NextResponse.json(data,{headers:{'Cache-Control':'private, max-age=15'}});}catch(e){return NextResponse.json({error:String(e).slice(0,160)},{status:503});}}
 const chain=(params.get('chain')||'all').toLowerCase();const q=(params.get('q')||'').trim();
 const verifiedEvents=await prisma.indexedChainEvent.findMany({where:{...(chain==='all'?{}:{chain}),tokenAddress:{not:null},eventType:{in:['pair_created','swap']}},select:{chain:true,tokenAddress:true},distinct:['chain','tokenAddress'],take:10000});
 const verifiedByChain=new Map<string,string[]>();for(const event of verifiedEvents){if(!event.tokenAddress)continue;const list=verifiedByChain.get(event.chain)||[];list.push(event.tokenAddress);verifiedByChain.set(event.chain,list);}
 const coins=await prisma.coin.findMany({where:{status:'active',address:{not:null},...(chain==='all'?{}:{network:chain}),...(q?{OR:[{name:{contains:q}},{symbol:{contains:q}},{address:{contains:q}}]}:{})},include:{ticks:{orderBy:{tickAt:'desc'},take:1}},orderBy:{createdAt:'desc'},take:Math.min(100,Math.max(1,Number(params.get('limit')||50)))});
 const pairs=coins.filter(c=>(verifiedByChain.get(c.network)||[]).some(a=>a.toLowerCase()===c.address!.toLowerCase())).map(c=>{const t=c.ticks[0];return {key:`${c.network}:${c.address}`,chain:c.network,dex:'Pulsepit indexed',pairAddress:c.address||'',pairUrl:'',tokenAddress:c.address||'',tokenName:c.name,tokenSymbol:c.symbol,quoteAddress:'',quoteName:'USD',quoteSymbol:'USD',priceUsd:Number(t?.priceUsd||0),priceNative:0,priceChange:{m5:null,h1:null,h6:null,h24:null},volume:{m5:null,h1:null,h6:null,h24:Number(t?.volume24hUsd||0)},txns:{},liquidityUsd:Number(t?.liquidityUsd||c.liquidityUsd||0),fdvUsd:null,marketCapUsd:null,createdAt:null,tokenImage:c.logoUrl||null,boostCount:0,source:'Pulsepit first-party indexer',marketScore:Number(t?.volume24hUsd||0)};});return NextResponse.json({pairs,count:pairs.length,provider:'Pulsepit first-party indexed database',providerEnabled:false,note:'Only tokens with first-party indexed pair creation or swap events are returned. Missing price changes and creation metadata are null, not inferred. Enable a separately licensed provider or DexScreener only with express written authorization for Pulsepit.'},{headers:{'Cache-Control':'private, max-age=10'}});
}
