export const industries=['real-estate','healthcare','beauty','education','e-commerce','agriculture','professional-services','other'];
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function parseClassification(form){
 const account=form.get('account')||'',project=form.get('project')?.trim()||'',industry=form.get('industry')||'',market=form.get('market')?.trim().toUpperCase()||'',from=form.get('from')||'',to=form.get('to')||'',evidence=form.get('evidence')?.trim()||'';
 if(!/^act_\d+$/.test(account)||! /^[a-z0-9][a-z0-9-]{1,63}$/.test(project)||!industries.includes(industry)||! /^(?:[A-Z]{2}(?:,[A-Z]{2})*|MULTI)$/.test(market)||market.length>80||!date(from)||(to&&(!date(to)||to<=from))||evidence.length<5||evidence.length>240||form.get('confirmed')!=='yes')return null;
 if(market!=='MULTI'&&new Set(market.split(',')).size!==market.split(',').length)return null;
 return {account,project,industry,market,from,to:to||null,evidence};
}
