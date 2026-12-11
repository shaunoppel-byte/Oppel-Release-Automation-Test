import {createPrivateKey, sign} from 'node:crypto';
const repository='shaunoppel-byte/Oppel-Release-Automation-Test';
const repositoryId=1492804655, appId=6168033;
const context='GP-23 / sandbox enforcement';
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function api(path,token,method='GET',body){
 const res=await fetch('https://api.github.com'+path,{method,redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'oppel-release-sandbox'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
 if(!res.ok)throw Error('GitHub API '+method+' failed: HTTP '+res.status);
 return res.json();
}
async function main(){
 if(process.env.GITHUB_REPOSITORY!==repository||process.env.GITHUB_REF!=='refs/heads/main'||process.env.GITHUB_EVENT_NAME!=='workflow_dispatch')throw Error('Not trusted sandbox invocation');
 const pem=process.env.RELEASE_APP_PRIVATE_KEY;
 if(!pem)throw Error('Missing RELEASE_APP_PRIVATE_KEY');
 const now=Math.floor(Date.now()/1000);
 const unsigned=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iat:now-60,exp:now+540,iss:String(appId)});
 let jwt;try{jwt=unsigned+'.'+sign('RSA-SHA256',Buffer.from(unsigned),createPrivateKey(pem)).toString('base64url');}catch{throw Error('Invalid private key format');}
 const app=await api('/app',jwt);
 if(app.id!==appId)throw Error('App identity mismatch');
 const installation=await api('/repos/'+repository+'/installation',jwt);
 if(installation.app_id!==appId||installation.repository_selection!=='selected'||installation.suspended_at)throw Error('Unexpected installation scope');
 const issued=await api('/app/installations/'+installation.id+'/access_tokens',jwt,'POST',{repository_ids:[repositoryId],permissions:{checks:'write',contents:'read',actions:'read',pull_requests:'read',metadata:'read'}});
 const token=issued.token;
 if(typeof token!=='string'||!token)throw Error('No installation token');
 const actual=await api('/repos/'+repository,token);
 if(actual.id!==repositoryId||actual.full_name!==repository)throw Error('Repository mismatch');
 const sha=process.env.GITHUB_SHA;
 if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Invalid sandbox revision');
 const branch=await api('/repos/'+repository+'/branches/main',token);
 if(branch.commit.sha!==sha)throw Error('Main moved');
 const branches=['sandbox/gate-pass-round2','sandbox/gate-fail-round2'];
 const pending=await api('/repos/'+repository+'/pulls?state=open&base=main&per_page=100',token);
 if(!Array.isArray(pending)||pending.length>=100)throw Error('Invalid or incomplete sandbox PR inventory');
 const results=[];
 for(const name of branches){
  const found=pending.filter(p=>p.head?.ref===name);
  if(found.length!==1)throw Error('Missing isolated test PR');
  const p=found[0],head=p.head.sha;
  if(p.head.repo?.id!==repositoryId||p.base.repo?.id!==repositoryId||p.base.ref!=='main'||p.base.sha!==sha||p.state!=='open'||p.draft||p.user?.login!=='shaunoppel-byte'||!(/^[a-f0-9]{40}$/.test(head)))throw Error('Unsupported sandbox PR');
  const files=await api('/repos/'+repository+'/pulls/'+p.number+'/files?per_page=100',token);
  if(!Array.isArray(files)||files.length!==1||files[0].filename!=='fixtures/release-case.json'||!['added','modified'].includes(files[0].status))throw Error('Unexpected changed files');
  const item=await api('/repos/'+repository+'/contents/fixtures/release-case.json?ref='+head,token);
  if(item.type!=='file'||item.encoding!=='base64'||item.size>1000||item.sha!==files[0].sha)throw Error('Unexpected fixture');
  const data=JSON.parse(Buffer.from(item.content,'base64').toString('utf8'));
  if(!data||Object.keys(data).sort().join(',')!=='expected,value'||!Number.isSafeInteger(data.value)||!Number.isSafeInteger(data.expected))throw Error('Invalid synthetic fixture');
  const eligible=data.value===data.expected;
  if(eligible!==(name===branches[0]))throw Error('Fixture did not produce expected outcome');
  results.push({number:p.number,head,name,eligible});
 }
 for(const r of results){
  const latest=await api('/repos/'+repository+'/pulls/'+r.number,token);
  const main=await api('/repos/'+repository+'/branches/main',token);
  if(latest.head?.sha!==r.head||latest.base?.sha!==sha||latest.state!=='open'||latest.draft||main.commit.sha!==sha)throw Error('Sandbox revision moved');
  const conclusion=r.eligible?'success':'failure';
  const check=await api('/repos/'+repository+'/check-runs',token,'POST',{name:context,head_sha:r.head,status:'completed',conclusion,output:{title:'Synthetic sandbox '+conclusion,summary:'Checks only an isolated JSON fixture. No candidate code executed and no production authority.'}});
  if(check.app?.id!==appId||check.head_sha!==r.head||check.name!==context||check.conclusion!==conclusion)throw Error('Check identity mismatch');
  console.log('Sandbox PR '+r.number+' expected '+conclusion+'; check ID '+check.id);
 }
 console.log('Both synthetic results published. Ruleset enforcement must be tested separately.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
