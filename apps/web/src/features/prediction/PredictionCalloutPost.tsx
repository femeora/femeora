'use client';

import { ApiPredictionActionPreparationSchema, type ApiPredictionCallout } from '@fomeora/types';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';

import { useToast } from '@/components/feedback/toast';
import { ArrowRight } from '@/components/ui/icons';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

export function PredictionCalloutPost({ callout }: { callout: ApiPredictionCallout }) {
  const wallet=useWallet(); const [open,setOpen]=useState(false); const [yes,setYes]=useState('1'); const [usdg,setUsdg]=useState('1'); const [message,setMessage]=useState<string|null>(null);
  const showResult=useToast(state=>state.show);
  const tail=async()=>{if(!wallet.account)return void wallet.connect(); setMessage(null); try { const prepared=await browserApiRequest(`/v1/prediction-callouts/${callout.id}/tail/prepare`,ApiPredictionActionPreparationSchema,{method:'POST',body:{walletAddress:wallet.account,outcomeAmount:yes,collateralAmount:usdg}}); for(const approval of prepared.approvals){const hash=await sendPreparedTransaction(approval,wallet.account);if((await waitForWalletReceipt(hash)).status!=='success')throw new Error('APPROVAL_FAILED');}const hash=await sendPreparedTransaction(prepared.transaction,wallet.account);if((await waitForWalletReceipt(hash)).status!=='success')throw new Error('TAIL_FAILED');showResult('Your exact-range Tail position is confirmed.',{title:'Tail position opened',tone:'success',transactionHash:hash,...(wallet.config?{explorerUrl:wallet.config.explorerUrl}:{})});setOpen(false);} catch {setMessage('Tail transaction could not be completed.');}};
  return <article className="border-b border-line px-gutter py-5">
    <div className="flex gap-3">{callout.caller.avatarUrl?<Image src={callout.caller.avatarUrl} alt="" width={40} height={40} className="size-10 rounded-full object-cover"/>:<div className="size-10 rounded-full border border-line bg-panel-2"/>}<div><p className="text-sm font-medium">{callout.caller.name??callout.caller.handle} <span className="font-normal text-muted">@{callout.caller.handle}</span></p>{callout.caption?<p className="mt-2 text-sm">{callout.caption}</p>:null}</div></div>
    <div className="mt-4 border border-line bg-panel/80 p-4"><Link href={`/m/${callout.marketId}`} className="block"><div className="flex justify-between gap-4"><div><p className="t-label text-signal">Prediction market callout</p><p className="mt-2 font-medium leading-snug">{callout.question}</p><p className="mt-2 text-sm text-muted">{callout.side} liquidity range</p></div><span className="t-label text-muted">#{callout.positionId}</span></div><div className="mt-4 flex flex-wrap gap-2"><span className="t-label inline-flex items-center gap-2 border border-line px-2 py-1"><span>{callout.lowerBin}%</span><ArrowRight aria-hidden="true" className="size-3.5"/><span>{callout.upperBin}%</span></span><span className="t-label border border-line px-2 py-1">{callout.upperBin-callout.lowerBin+1} bins</span><span className="t-label border border-line px-2 py-1">{callout.tails} tails</span></div></Link><div className="mt-4 text-right"><button onClick={()=>setOpen(value=>!value)} className="glass-control t-label inline-flex min-h-9 items-center gap-2 px-3">Tail exact range <ArrowRight aria-hidden="true" className="size-4"/></button></div>{open?<div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2"><label><span className="t-label text-muted">YES amount</span><input className="glass-control mt-1 w-full p-2" value={yes} onChange={e=>setYes(e.target.value)}/></label><label><span className="t-label text-muted">USDG amount</span><input className="glass-control mt-1 w-full p-2" value={usdg} onChange={e=>setUsdg(e.target.value)}/></label><button className="glass-control t-label min-h-10 sm:col-span-2" onClick={()=>void tail()}>Review Tail transaction</button></div>:null}{message?<p className="mt-3 text-sm text-muted">{message}</p>:null}</div>
  </article>;
}
