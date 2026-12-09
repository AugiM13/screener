/**
 * BettingPros-only, fixed-unit paper research. No API calls, account access, or bet execution.
 *
 * Inputs must be authorized contemporaneous records, not current odds joined to old results.
 * Each model observation expressly identifies the same event, subject, market, side and line.
 * Leave missing metadata missing; never infer a model side or line from the displayed quote.
 * Fee is the extra fraction of stake paid on all outcomes (e.g. .01 for a 1% surcharge).
 *
 * Study: freeze this screen before capture; compare cover bands at the same EV floor.
 * Primary metric: flat-unit net ROI by band. Report sample size, W/L/push, pending and game
 * count; same-game rows aren't independent. Keep parlays separate. Use a later untouched
 * sample before testing on a different provider; do not tune on and validate against one sample.
 */
export const policy=Object.freeze({minCover:.525, minNetEV:.015, minStars:3, maxQuoteAgeMs:1200000,minOdds:-300,maxOdds:500,grossMax:.40,luckyMin:.45,sweetMin:.02,sweetMax:.10,sweetOddsMin:-150,sweetOddsMax:150,outlierEV:.15,outlierGap:.08});
export function implied(odds){
  if(!Number.isFinite(odds)||Math.abs(odds)<100)return null;
  return odds<0?-odds/(100-odds):100/(100+odds);
}
function identity(x){
  if(!x||!['event','subject','market','side'].every(k=>typeof x[k]==='string'&&x[k].trim()))return null;
  const side=x.side.trim().toLowerCase();
  if(!Object.hasOwn(x,'line')||(x.line!==null&&!Number.isFinite(x.line))||(['over','under'].includes(side)&&x.line===null))return null;
  return JSON.stringify([x.event,x.subject,x.market,side,x.line]);
}
function observation(offer,model,scannedAt){
  const key=identity(offer),q=implied(offer?.odds);
  if(offer?.source!=='BettingPros'||model?.source!=='BettingPros'||!key||key!==identity(model))return {status:'unverified',reason:'Exact BettingPros model selection not confirmed'};
  const p=model.prob,fee=offer.fee??0;
  if(q===null||typeof p!=='number'||!(p>0&&p<1)||!Number.isInteger(model.stars)||model.stars<1||model.stars>5||!Number.isFinite(fee)||fee<0)return {status:'unverified',reason:'Invalid or missing odds, probability, stars, or fee'};
  if(typeof offer.book!=='string'||!offer.book.trim()||/novig|prizepicks|underdog|sleeper|pick.?6/i.test(offer.book))return {status:'unverified',reason:'Named standard sportsbook required'};
  const scan=Date.parse(scannedAt),quote=Date.parse(offer.quotedAt),start=Date.parse(offer.start);
  const asOf=Date.parse(model.asOf);
  if(![scan,quote,start,asOf].every(Number.isFinite)||quote>scan||asOf>scan||scan-quote>policy.maxQuoteAgeMs||start<=scan)return {status:'unverified',reason:'No verified fresh pregame quote or model snapshot'};
  const decimal=1/q;
  const netEV=(p*decimal-1-fee)/(1+fee);
  const baseMarket=offer.marketProb;
  const market=Number.isFinite(baseMarket)&&baseMarket>0&&baseMarket<1?baseMarket:null;
  const gross=p*decimal-1, marketEV=market===null?null:(market*decimal-1-fee)/(1+fee);
  const outlier=netEV>policy.outlierEV||(market!==null&&p-market>policy.outlierGap);
  const band=p<.525?'45–<52.5%':p<.60?'52.5–<60%':p<.70?'60–<70%':'70%+';
  const qualifies=offer.odds>=policy.minOdds&&offer.odds<=policy.maxOdds&&gross<=policy.grossMax&&
    netEV+1e-12>=policy.minNetEV&&model.stars>=policy.minStars&&!(outlier&&marketEV!==null&&marketEV<=0);
  const baseline=qualifies&&p>=policy.minCover;
  const lucky=qualifies&&p>=policy.luckyMin&&p<policy.minCover;
  const sweet=(baseline||lucky)&&!outlier&&netEV+1e-12>=policy.sweetMin&&netEV<=policy.sweetMax+1e-12&&
    offer.odds>=policy.sweetOddsMin&&offer.odds<=policy.sweetOddsMax&&(marketEV===null||marketEV>0);
  const filters={baseline,sweetOnly:baseline&&sweet,luckyOn:baseline||lucky,both:sweet};
  return {status:baseline?'pass':'skip',key,book:offer.book,game:offer.event,scan:scannedAt,cover:p,band,decimal,fee,netEV,breakEven:(1+fee)/decimal,stars:model.stars,filters,lane:lucky?'Feeling Lucky':baseline?'Regular':null};
}
export {observation as screen};
// Visibility (PASS-only, already in Bet Log, sorting, show units) does not alter inclusion.
export function summarize(records,variant='baseline'){
  if(!['baseline','sweetOnly','luckyOn','both'].includes(variant))throw RangeError('Unknown paper filter variant');
  const first=new Map();
  for(const r of [...records].sort((a,b)=>Date.parse(a.scan)-Date.parse(b.scan))){
    if(!r.filters?.[variant]||!r.key)continue;
    const prior=first.get(r.key);
    if(!prior||(Date.parse(r.scan)===Date.parse(prior.scan)&&r.netEV>prior.netEV))first.set(r.key,r);
  }
  const labels=[...(['luckyOn','both'].includes(variant)?['45–<52.5%']:[]),'52.5–<60%','60–<70%','70%+','All passes'];
  const groups=labels.map(band=>({band,win:0,loss:0,push:0,pending:0,netUnits:0,settledOutlay:0,games:new Set()}));
  for(const r of first.values()){
    const result=['win','loss','push'].includes(r.result)?r.result:'pending';
    for(const g of groups.filter(x=>x.band===r.band||x.band==='All passes')){
      g[result]++;g.games.add(r.game);
      // Fee is a nonrefundable surcharge, including a push, in this explicit model.
      if(result==='pending')continue;
      g.settledOutlay+=1+r.fee;
      g.netUnits+=(result==='win'?r.decimal-1:result==='loss'?-1:0)-r.fee;
    }
  }
  return groups.map(({games,...g})=>({...g,games:games.size,hitRate:g.win+g.loss?g.win/(g.win+g.loss):null,roi:g.settledOutlay?g.netUnits/g.settledOutlay:null}));
}
