import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
export async function PATCH(req:NextRequest, ctx:{params:{id:string}}){
  const session=await getSession(); if(!session)return NextResponse.json({error:'unauthorized'},{status:401});
  const id=Number(ctx.params.id); if(!Number.isInteger(id))return NextResponse.json({error:'bad_pool_id'},{status:400});
  const pool=await prisma.liquidityPool.findUnique({where:{id}}); if(!pool)return NextResponse.json({error:'pool_not_found'},{status:404});
  if(pool.ownerUserId!==session.userId && session.user.role!=='admin')return NextResponse.json({error:'owner_only'},{status:403});
  const b=await req.json().catch(()=>({})) as Record<string,unknown>; const data:any={};
  if(b.feeBps!==undefined){const v=Number(b.feeBps);if(!Number.isInteger(v)||v<1||v>500)return NextResponse.json({error:'fee_must_be_1_to_500_bps'},{status:400});data.feeBps=v;}
  if(b.visible!==undefined){if(typeof b.visible!=='boolean')return NextResponse.json({error:'visible_must_be_boolean'},{status:400});data.visible=b.visible;}
  if(b.status!==undefined){if(!['active','paused','closed'].includes(String(b.status)))return NextResponse.json({error:'invalid_status'},{status:400});data.status=b.status;}
  for(const key of ['minPrice','maxPrice'] as const){if(b[key]!==undefined){const v=b[key]===null||b[key]===''?null:Number(b[key]);if(v!==null&&(!Number.isFinite(v)||v<=0))return NextResponse.json({error:'invalid_price_range'},{status:400});data[key]=v;}}
  if(data.minPrice!==undefined||data.maxPrice!==undefined){const low= data.minPrice===undefined?Number(pool.minPrice):data.minPrice;const high=data.maxPrice===undefined?Number(pool.maxPrice):data.maxPrice;if(low&&high&&low>=high)return NextResponse.json({error:'min_price_must_be_below_max_price'},{status:400});}
  if(b.description!==undefined)data.description=String(b.description).slice(0,280);
  const updated=await prisma.liquidityPool.update({where:{id},data});
  return NextResponse.json({ok:true,pool:updated,notice:'Dashboard configuration updated. On-chain settings change only through a deployed, audited pool contract.'});
}
