import {createPrivateKey, sign} from 'node:crypto';
const repository='shaunoppel-byte/Oppel-Release-Automation-Test';
const repositoryId=1492804655, appId=6168033;
const context='GP-23 / sandbox connectivity';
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
 const check=await api('/repos/'+repository+'/check-runs',token,'POST',{name:context,head_sha:sha,status:'completed',conclusion:'success',output:{title:'Sandbox connectivity verified',summary:'Dedicated App identity, scoped token and check publication verified. Not a production release decision.'}});
 if(check.app?.id!==appId||check.head_sha!==sha||check.name!==context||check.conclusion!=='success')throw Error('Check identity mismatch');
 console.log('Sandbox App connectivity verified; check ID '+check.id+'; no production release authority.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
