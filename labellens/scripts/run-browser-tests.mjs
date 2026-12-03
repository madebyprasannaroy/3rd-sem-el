import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url),cwd=process.cwd(),port=3107;
const temporary=path.join(cwd,'.browser-tmp');await mkdir(temporary,{recursive:true});
const env={...process.env,NEXT_TELEMETRY_DISABLED:'1',E2E_BASE_URL:`http://127.0.0.1:${port}`,TEMP:temporary,TMP:temporary};
const server=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'start','-H','127.0.0.1','-p',String(port)],{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
let output='';server.stdout.on('data',chunk=>{output+=chunk});server.stderr.on('data',chunk=>{output+=chunk});
try{
  let ready=false;for(let attempt=0;attempt<60;attempt++){try{const response=await fetch(`${env.E2E_BASE_URL}/api/health`);if(response.ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,500));}
  if(!ready)throw new Error(`Preview did not start: ${output}`);
  const specs=process.argv.slice(2);
  const result=spawn(process.execPath,[require.resolve('@playwright/test/cli'),'test',...(specs.length?specs:['workflow-smoke.spec.ts','supply-chain.spec.ts']),'--workers=1'],{cwd,env,windowsHide:true,stdio:'inherit'});
  const code=await new Promise(resolve=>result.once('exit',resolve));process.exitCode=code??1;
}finally{server.kill();}
