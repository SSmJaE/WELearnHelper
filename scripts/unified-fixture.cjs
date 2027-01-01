// Isolated browser fixture. All course and API requests are supplied by the test.
const t = require('typescript');
const path = require('node:path');
const fs = require('node:fs');
const prefix = 'projects/welearn/exercise/';
let js = String.raw`(() => {
  const process = {env:{WELEARN_UNIFIED:'1'}};
  const modules = {
    '@utils/polyfill/request': {default:{post:async(path,init)=>{
      const value=await window.unifiedPost(path,init.body);
      if(value.error) throw Error('Request unavailable');
      return {json:async()=>value};
    }}},
    '@/metadata.json': {default:{projects:{welearn:{version:'1.3.0'}}}},
    '@src/projects/welearn/exercise/manifest/resource': {
      isManifestCourse:()=>!!window.courseXml,readManifestResource:async()=>new DOMParser().parseFromString(window.courseXml,'application/xml')
    },
    '@src/store':{store:{userSettings:{solveInterval:0}}},
    '@src/utils':{sleep:async()=>{}}, './parser':{openMarker:()=>false,isRepeat:()=>false,unusedChoiceBlank:()=>false,optionBlankControls:()=>false}
  };
  window.angular={element:el=>({controller:name=>name.startsWith('et')?window.etKey:undefined, injector:()=>undefined})};
  const require=id=>{if(!modules[id])throw Error('Missing test dependency '+id);return modules[id]};
`;
function add(id, file) {
    const data=fs.readFileSync(path.join(__dirname,'../src',file+'.ts'),'utf8');
    const body=t.transpileModule(data,{compilerOptions:{module:t.ModuleKind.CommonJS,target:t.ScriptTarget.ES2020}}).outputText;
    js+='\n((exports)=>{'+body+'\n})(modules['+JSON.stringify(id)+']={});\n';
}
add('../controls',prefix+'controls');
add('@src/projects/welearn/provenance','projects/welearn/provenance');
js+="window.receiveHost=modules['@src/projects/welearn/provenance'].receiveHostProvenance;";
js+="modules['@src/projects/welearn/exercise/controls']=modules['../controls'];";
add('./unified-capture','api/unified-capture');
add('./unified-events','api/unified-events');
add('./unified-page','api/unified-page');
add('practice','api/unified-practice');
add('data',prefix+'dataSolution/solver');
add('et',prefix+'et/solver');
add('xml',prefix+'manifest/solver');
js+=String.raw`
window.bridge=modules.practice;
window.checkPage=async (change=false)=>{
    const remote=await bridge.readUnifiedExercise();
    if(!remote)return null;
    const {answers,kind}=remote;
    const solve=kind==='ET'?modules.et.solveEt:kind==='MANIFEST'?modules.xml.solveManifest:modules.data.solveDataSolution;
    if(change) document.querySelector('input').value='SYNTHETIC_EDIT';
    const solved=await solve(answers);
    await bridge.reportUnified(answers,solved.unresolved);
    return {kind, count:answers.length,filled:solved.filled};
};
})();`;
process.stdout.write(js);
