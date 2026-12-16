import {pathToFileURL} from 'node:url';

export async function launchQaBrowser(){
 const runtime=process.env.TERRAWEAVE_PLAYWRIGHT?.trim();
 const executablePath=process.env.TERRAWEAVE_CHROMIUM_EXECUTABLE_PATH?.trim();
 const {chromium}=runtime?await import(pathToFileURL(runtime).href):await import('playwright');
 return chromium.launch({
  headless:true,
  ...(executablePath?{executablePath}:{}),
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking']
 });
}
