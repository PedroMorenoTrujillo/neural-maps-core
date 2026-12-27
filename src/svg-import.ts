import type {Bounds,Geometry,JsonValue,MapResult,Position,SourceMetadata} from './types.js';
import type {PreparedPlanarMap,PlanarSubpath,SvgPathOptions} from './planar.js';
import {flattenSvgPath,planarSubpathsGeometry,preparePlanarMap} from './planar.js';
import {attempt,fail,finite,freeze,record,text} from './validation.js';

export type SvgTransform=readonly [number,number,number,number,number,number];
export interface SvgMapImportOptions extends SvgPathOptions {
  readonly source:SourceMetadata;readonly idAttribute?:string;readonly nameAttribute?:string;
  readonly maxFeatures?:number;readonly maxElements?:number;readonly maxXmlDepth?:number;
}
export interface SvgImportedElement {readonly id:string;readonly tag:string;readonly sourcePath:string;readonly transform:SvgTransform;readonly vertexCount:number;}
export interface SvgMapImport {
  readonly map:PreparedPlanarMap;readonly sourceText:string;readonly viewBox:Bounds|undefined;
  readonly viewport:Readonly<{width:number|undefined;height:number|undefined}>;
  readonly elements:readonly SvgImportedElement[];readonly tolerance:number;
}
interface Node {name:string;attributes:Record<string,string>;children:Array<Node|string>;}
const identity:SvgTransform=[1,0,0,1,0,0];
const maxCoordinate=1e12;
const budget=(v:unknown,fallback:number,max:number,path:string):number=>{const n=v===undefined?fallback:finite(v,path);if(!Number.isInteger(n)||n<1||n>max)fail('INVALID_SVG_BUDGET','SVG budgets must be bounded positive integers.',path);return n;};
const numberPattern=/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
function numbers(value:string,path:string,max=1_000_000):number[]{
  const out:number[]=[];let i=0,previous=false;
  while(i<value.length){while(/[\x20\t\r\n]/.test(value[i]??''))i++;if(i===value.length)break;if(value[i]===','){if(!previous)fail('INVALID_SVG_NUMBER_LIST','Unexpected comma in a number list.',path);i++;while(/[\x20\t\r\n]/.test(value[i]??''))i++;if(i===value.length||value[i]===',')fail('INVALID_SVG_NUMBER_LIST','Missing value after a comma.',path);}numberPattern.lastIndex=i;const match=numberPattern.exec(value);if(!match)fail('INVALID_SVG_NUMBER_LIST','Expected SVG numbers without units or percentages.',path);i+=match[0].length;const n=Number(match[0]);if(!Number.isFinite(n)||Math.abs(n)>maxCoordinate)fail('PLANAR_COORDINATE_RANGE','SVG numbers must be finite and within ±1e12.',path);if(out.length>=max)fail('SVG_NUMBER_LIMIT','SVG number list exceeds its budget.',path);out.push(n);previous=true;
  }return out;
}
const matrix=(value:readonly number[],path:string):SvgTransform=>{if(value.length!==6||value.some(n=>!Number.isFinite(n)||Math.abs(n)>maxCoordinate))fail('SVG_TRANSFORM_RANGE','Affine transform must be finite and bounded.',path);return [...value] as unknown as SvgTransform;};
const multiply=(a:SvgTransform,b:SvgTransform):SvgTransform=>matrix([a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]],'transform');
/** Parse SVG affine transforms as data; no browser or executable expressions are involved. */
export function parseSvgTransform(input:string):MapResult<SvgTransform>{return attempt(()=>{
  if(typeof input!=='string'||input.length>65536)fail('SVG_TRANSFORM_LIMIT','Transform text must fit its character budget.','transform');let i=0,out=identity,count=0;
  while(i<input.length){while(/[\x20\t\r\n]/.test(input[i]??''))i++;if(input[i]===','){if(!count)fail('INVALID_SVG_TRANSFORM','A transform list cannot begin with a comma.','transform');i++;while(/[\x20\t\r\n]/.test(input[i]??''))i++;if(i===input.length||input[i]===',')fail('INVALID_SVG_TRANSFORM','Expected a transform after its separator.','transform');}if(i===input.length)break;const match=/^(matrix|translate|scale|rotate|skewX|skewY)\s*\(/.exec(input.slice(i));if(!match)fail('INVALID_SVG_TRANSFORM','Unsupported or malformed SVG transform.','transform['+i+']');if(++count>128)fail('SVG_TRANSFORM_LIMIT','Transform list exceeds its operation budget.','transform');i+=match[0].length;const end=input.indexOf(')',i);if(end<0)fail('INVALID_SVG_TRANSFORM','Unclosed SVG transform.','transform');const args=numbers(input.slice(i,end),'transform',6);i=end+1;let next:SvgTransform;
    switch(match[1]){
      case 'matrix':next=matrix(args,'transform');break;
      case 'translate':if(args.length<1||args.length>2)fail('INVALID_SVG_TRANSFORM','translate expects one or two arguments.','transform');next=[1,0,0,1,args[0]!,args[1]??0];break;
      case 'scale':if(args.length<1||args.length>2)fail('INVALID_SVG_TRANSFORM','scale expects one or two arguments.','transform');next=[args[0]!,0,0,args[1]??args[0]!,0,0];break;
      case 'rotate':{if(args.length!==1&&args.length!==3)fail('INVALID_SVG_TRANSFORM','rotate expects an angle and optional center.','transform');const angle=args[0]!%360*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),x=args[1]??0,y=args[2]??0;next=multiply(multiply([1,0,0,1,x,y],[c,s,-s,c,0,0]),[1,0,0,1,-x,-y]);break;}
      default:{if(args.length!==1)fail('INVALID_SVG_TRANSFORM','skew expects one angle.','transform');const angle=args[0]!%180;if(Math.abs(Math.abs(angle)-90)<1e-10)fail('SVG_TRANSFORM_RANGE','Singular skew is unsupported.','transform');const t=Math.tan(angle*Math.PI/180);next=match[1]==='skewX'?[1,0,t,1,0,0]:[1,t,0,1,0,0];}
    }out=multiply(out,next);
  }return Object.freeze([...out]) as SvgTransform;
});}
function decodeEntities(value:string,path:string):string{
  if(value.includes('<'))fail('INVALID_SVG_XML','Literal < is forbidden in XML attributes.','svg');
  return value.replace(/&([^;]*);|&/g,(whole,entity:string|undefined)=>{if(entity==='amp')return '&';if(entity==='lt')return '<';if(entity==='gt')return '>';if(entity==='quot')return '"';if(entity==='apos')return "'";let n:number;if(entity&&/^#\d+$/.test(entity))n=Number(entity.slice(1));else if(entity&&/^#x[\da-f]+$/i.test(entity))n=parseInt(entity.slice(2),16);else return fail('SVG_ENTITY_UNSUPPORTED','Only predefined and numeric XML entities are supported.',path);if(!Number.isInteger(n)||n<0x20&&n!==9&&n!==10&&n!==13||n>0x10ffff||n>=0xd800&&n<=0xdfff||n===0xfffe||n===0xffff)fail('INVALID_SVG_ENTITY','Invalid XML character reference.',path);return String.fromCodePoint(n);});
}
function parseXml(input:string,maxElements:number,maxDepth:number):Node{
  let i=0,elements=0,root:Node|undefined,prolog=false;const stack:Node[]=[];
  if(input.charCodeAt(0)===0xfeff)i++;
  const appendText=(value:string)=>{if(!value.trim())return;const parent=stack.at(-1);if(!parent||parent.name!=='title'&&parent.name!=='desc')fail('SVG_TEXT_UNSUPPORTED','Only title and desc may contain text.','svg['+i+']');parent.children.push(decodeEntities(value,'svg.text'));};
  while(i<input.length){
    if(input[i]!=='<'){const next=input.indexOf('<',i),end=next<0?input.length:next;appendText(input.slice(i,end));i=end;continue;}
    if(input.startsWith('<!--',i)){const end=input.indexOf('-->',i+4);if(end<0||input.slice(i+4,end).includes('--'))fail('INVALID_SVG_XML','Malformed XML comment.','svg['+i+']');i=end+3;continue;}
    if(input.startsWith('<?',i)){const end=input.indexOf('?>',i+2);if(prolog||root||stack.length||end<0||!/^<\?xml\s+version\s*=\s*['"]1\.[01]['"](?:\s+encoding\s*=\s*['"]UTF-8['"])?(?:\s+standalone\s*=\s*['"](?:yes|no)['"])?\s*\?>$/i.test(input.slice(i,end+2)))fail('SVG_PROCESSING_INSTRUCTION','Only a leading XML declaration is supported.','svg['+i+']');prolog=true;i=end+2;continue;}
    if(input.startsWith('<!',i))fail('SVG_DECLARATION_UNSUPPORTED','DTD, entities and declarations are unsupported.','svg['+i+']');
    i++;if(input[i]==='/'){i++;const match=/^[A-Za-z_][\w.:-]*/.exec(input.slice(i));if(!match)fail('INVALID_SVG_XML','Invalid closing tag.','svg['+i+']');i+=match[0].length;while(/[\x20\t\r\n]/.test(input[i]??''))i++;if(input[i++]!=='>')fail('INVALID_SVG_XML','Malformed closing tag.','svg');if(stack.pop()?.name!==match[0])fail('SVG_TAG_MISMATCH','XML tags must close in order.','svg');continue;}
    const match=/^[A-Za-z_][\w.:-]*/.exec(input.slice(i));if(!match)fail('INVALID_SVG_XML','Invalid SVG element name.','svg['+i+']');const name=match[0];if(!['svg','g','path','polygon','polyline','rect','circle','ellipse','line','title','desc'].includes(name))fail('SVG_ELEMENT_UNSUPPORTED','Unsupported SVG element: '+name,'svg.'+name);i+=name.length;const attributes:Record<string,string>=Object.create(null);let closed=false;
    while(true){const before=i;while(/[\x20\t\r\n]/.test(input[i]??''))i++;if(input.startsWith('/>',i)){i+=2;closed=true;break;}if(input[i]==='>'){i++;break;}if(i===before)fail('INVALID_SVG_XML','Attributes must be separated by whitespace.','svg['+i+']');const key=/^[A-Za-z_][\w.:-]*/.exec(input.slice(i));if(!key)fail('INVALID_SVG_XML','Malformed attribute name.','svg['+i+']');i+=key[0].length;while(/[\x20\t\r\n]/.test(input[i]??''))i++;if(input[i++]!=='=')fail('INVALID_SVG_XML','An attribute needs an equals sign.','svg');while(/[\x20\t\r\n]/.test(input[i]??''))i++;const quote=input[i++];if(quote!=='"'&&quote!=="'")fail('INVALID_SVG_XML','Attributes must be quoted.','svg');const end=input.indexOf(quote,i);if(end<0)fail('INVALID_SVG_XML','Unclosed attribute.','svg');if(Object.hasOwn(attributes,key[0]))fail('SVG_DUPLICATE_ATTRIBUTE','SVG attributes must be unique.','svg.'+key[0]);attributes[key[0]]=decodeEntities(input.slice(i,end),'svg.'+key[0]);i=end+1;}
    if(++elements>maxElements)fail('SVG_ELEMENT_LIMIT','SVG exceeds its element budget.','svg');if(stack.length>=maxDepth)fail('SVG_DEPTH_LIMIT','SVG exceeds its XML nesting budget.','svg');const node:Node={name,attributes,children:[]};if(stack.length)stack.at(-1)!.children.push(node);else{if(root)fail('SVG_MULTIPLE_ROOTS','SVG must have one root.','svg');root=node;}if(!closed)stack.push(node);
  }
  if(stack.length||!root||root.name!=='svg')fail('INVALID_SVG_ROOT','Expected one complete svg root.','svg');return root;
}
const presentation=new Set(['fill','fill-rule','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','stroke-dashoffset','opacity','fill-opacity','stroke-opacity','vector-effect','display','visibility']);
function attributes(node:Node):Record<string,string>{
  const allowed=new Set(['id','name','class','transform','d','points','x','y','x1','y1','x2','y2','cx','cy','r','rx','ry','width','height','viewBox','preserveAspectRatio','version','xmlns','role','aria-label','style']);
  for(const [name,value] of Object.entries(node.attributes)){if(/^on/i.test(name)||!allowed.has(name)&&!presentation.has(name)&&!/^data-[\w.-]+$/.test(name))fail('SVG_ATTRIBUTE_UNSUPPORTED','Unsupported SVG attribute: '+name,'svg.'+name);if(/url\s*\(|(?:javascript|data)\s*:/i.test(value)&&presentation.has(name))fail('SVG_RESOURCE_UNSUPPORTED','External or embedded paint resources require a separate adapter.','svg.'+name);}
  const out={...node.attributes};if(out.style!==undefined){for(const declaration of out.style.split(';')){if(!declaration.trim())continue;const colon=declaration.indexOf(':');if(colon<0)fail('SVG_STYLE_UNSUPPORTED','Malformed inline style.','svg.style');const name=declaration.slice(0,colon).trim(),value=declaration.slice(colon+1).trim();if(!presentation.has(name)||!value||/url\s*\(|!important|expression\s*\(|(?:javascript|data)\s*:/i.test(value))fail('SVG_STYLE_UNSUPPORTED','Only literal SVG presentation styles are supported.','svg.style');out[name]=value;}}
  if(out.xmlns!==undefined&&out.xmlns!=='http://www.w3.org/2000/svg')fail('SVG_NAMESPACE_UNSUPPORTED','The SVG namespace must match the SVG standard.','svg.xmlns');return out;
}
const scalar=(a:Record<string,string>,key:string,fallback?:number):number=>{if(a[key]===undefined){if(fallback!==undefined)return fallback;return fail('SVG_ATTRIBUTE_REQUIRED','Missing numeric shape attribute.','svg.'+key);}const n=numbers(a[key]!,'svg.'+key,1);if(n.length!==1)fail('INVALID_SVG_NUMBER','Expected one number.','svg.'+key);return n[0]!;};
function shapePath(tag:string,a:Record<string,string>):string{
  if(tag==='path'){if(a.d===undefined)fail('SVG_ATTRIBUTE_REQUIRED','A path needs a d attribute.','svg.d');return a.d;}
  if(tag==='line')return `M${scalar(a,'x1',0)} ${scalar(a,'y1',0)}L${scalar(a,'x2',0)} ${scalar(a,'y2',0)}`;
  if(tag==='polygon'||tag==='polyline'){if(a.points===undefined)fail('SVG_ATTRIBUTE_REQUIRED','Polygon/polyline needs points.','svg.points');const p=numbers(a.points,'svg.points');if(p.length%2||p.length<(tag==='polygon'?6:4))fail('INVALID_SVG_POINTS','Not enough coordinate pairs for this shape.','svg.points');return 'M'+p.join(' ')+(tag==='polygon'?'Z':'');}
  if(tag==='rect'){const x=scalar(a,'x',0),y=scalar(a,'y',0),w=scalar(a,'width'),h=scalar(a,'height');if(w<0||h<0)fail('INVALID_SVG_DIMENSION','Shape dimensions cannot be negative.','svg.rect');if(!w||!h)return `M${x} ${y}`;let rx=scalar(a,'rx',a.ry===undefined?0:scalar(a,'ry')),ry=scalar(a,'ry',rx);if(rx<0||ry<0)fail('INVALID_SVG_DIMENSION','Corner radii cannot be negative.','svg.rect');rx=Math.min(rx,w/2);ry=Math.min(ry,h/2);if(!rx||!ry)return `M${x} ${y}H${x+w}V${y+h}H${x}Z`;return `M${x+rx} ${y}H${x+w-rx}A${rx} ${ry} 0 0 1 ${x+w} ${y+ry}V${y+h-ry}A${rx} ${ry} 0 0 1 ${x+w-rx} ${y+h}H${x+rx}A${rx} ${ry} 0 0 1 ${x} ${y+h-ry}V${y+ry}A${rx} ${ry} 0 0 1 ${x+rx} ${y}Z`;}
  const cx=scalar(a,'cx',0),cy=scalar(a,'cy',0),rx=tag==='circle'?scalar(a,'r'):scalar(a,'rx'),ry=tag==='circle'?rx:scalar(a,'ry');if(rx<0||ry<0)fail('INVALID_SVG_DIMENSION','Radii cannot be negative.','svg.'+tag);if(!rx||!ry)return `M${cx} ${cy}`;return `M${cx+rx} ${cy}A${rx} ${ry} 0 1 0 ${cx-rx} ${cy}A${rx} ${ry} 0 1 0 ${cx+rx} ${cy}Z`;
}
/**
 * Import a strict, inert geometry subset: svg/g/path/polygon/polyline/rect/circle/
 * ellipse/line/title/desc. Unsupported elements/resources return diagnostics; no
 * element is silently discarded. Every shape requires its explicit source ID.
 */
export function importSvgMap(input:string,options:SvgMapImportOptions):MapResult<SvgMapImport>{return attempt(()=>{
  const o=record(options,'options'),allowed=new Set(['source','idAttribute','nameAttribute','maxFeatures','maxElements','maxXmlDepth','tolerance','maxVertices','maxCommands','maxCharacters','maxDepth']);for(const name of Object.keys(o))if(!allowed.has(name))fail('UNKNOWN_SVG_OPTION','Unknown SVG import option.','options.'+name);
  const maxCharacters=budget(o.maxCharacters,16_000_000,64_000_000,'options.maxCharacters'),maxVertices=budget(o.maxVertices,2_000_000,5_000_000,'options.maxVertices'),maxFeatures=budget(o.maxFeatures,100_000,100_000,'options.maxFeatures'),maxElements=budget(o.maxElements,100_000,100_000,'options.maxElements'),maxXmlDepth=budget(o.maxXmlDepth,64,128,'options.maxXmlDepth'),maxCommands=budget(o.maxCommands,1_000_000,2_000_000,'options.maxCommands'),maxDepth=budget(o.maxDepth,20,24,'options.maxDepth');
  if(typeof input!=='string'||input.length>maxCharacters||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input))fail('SVG_CHARACTER_LIMIT','SVG text must fit its budget and contain valid XML characters.','svg');
  const tolerance=o.tolerance===undefined?.25:finite(o.tolerance,'options.tolerance');if(tolerance<1e-9||tolerance>1e9)fail('INVALID_PATH_OPTION','Tolerance must be within supported bounds.','options.tolerance');const idAttribute=o.idAttribute===undefined?'id':text(o.idAttribute,'options.idAttribute'),nameAttribute=o.nameAttribute===undefined?'data-name':text(o.nameAttribute,'options.nameAttribute');
  const root=parseXml(input,maxElements,maxXmlDepth),elements:SvgImportedElement[]=[],features:Array<{type:string;id:string;properties:Record<string,JsonValue>;geometry:Geometry|null}>=[],ids=new Set<string>(),shapeTags=new Set(['path','polygon','polyline','rect','circle','ellipse','line']);let vertices=0;
  function walk(node:Node,parent:SvgTransform,parentFill:boolean,parentRule:'evenodd'|'nonzero'){
    if(node!==root&&node.name==='svg'||node.name!=='svg'&&node.name!=='g'&&node.name!=='title'&&node.name!=='desc'&&!shapeTags.has(node.name))fail('SVG_ELEMENT_UNSUPPORTED','Unsupported SVG element: '+node.name,'svg.'+node.name);
    const a=attributes(node);if(a.id!==undefined){const id=text(a.id,'svg.id');if(ids.has(id))fail('DUPLICATE_SVG_ID','SVG element IDs must be unique.','svg.id');ids.add(id);}
    const local=a.transform===undefined?{status:'ok' as const,value:identity}:parseSvgTransform(a.transform);if(local.status==='invalid')fail(local.diagnostic.code,local.diagnostic.message,local.diagnostic.path);const transform=multiply(parent,local.value),norm=Math.hypot(transform[0],transform[1],transform[2],transform[3]);if(transform[0]*transform[3]-transform[1]*transform[2]===0)fail('SVG_SINGULAR_TRANSFORM','Collapsed affine transforms require an explicit geometry policy.','svg.transform');
    const fill=a.fill===undefined?parentFill:a.fill!=='none',rule=a['fill-rule']??parentRule;if(rule!=='nonzero'&&rule!=='evenodd')fail('INVALID_FILL_RULE','SVG fill-rule must be nonzero or evenodd.','svg.fill-rule');
    if(shapeTags.has(node.name)){
      const id=a[idAttribute];if(id===undefined)fail('FEATURE_ID_REQUIRED','Every imported shape requires an explicit source identity.','svg.'+idAttribute);text(id,'svg.'+idAttribute);if(features.length>=maxFeatures)fail('FEATURE_LIMIT','SVG exceeds its feature budget.','svg');
      const sourcePath=shapePath(node.name,a),localTolerance=tolerance/Math.max(norm,1e-300);if(localTolerance<1e-9)fail('SVG_TRANSFORM_TOLERANCE','Transform scale needs a finer path tolerance than supported.','svg.transform');const flattened=flattenSvgPath(sourcePath,{tolerance:Math.min(1e9,localTolerance),maxVertices:Math.max(1,maxVertices-vertices),maxCommands,maxCharacters,maxDepth});if(flattened.status==='invalid')fail(flattened.diagnostic.code,flattened.diagnostic.message,'svg.'+id+'.'+flattened.diagnostic.path);vertices+=flattened.value.vertexCount;if(vertices>maxVertices)fail('PATH_VERTEX_LIMIT','SVG exceeds its total vertex budget.','svg');
      const paths:PlanarSubpath[]=flattened.value.subpaths.map(path=>({closed:path.closed,points:path.points.map(p=>{const x=transform[0]*p[0]+transform[2]*p[1]+transform[4],y=transform[1]*p[0]+transform[3]*p[1]+transform[5];if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>maxCoordinate||Math.abs(y)>maxCoordinate)fail('PLANAR_COORDINATE_RANGE','Transformed SVG coordinates exceed their supported bounds.','svg.'+id);return [x,y] as Position;})}));
      const childTitle=node.children.find((child):child is Node=>typeof child!=='string'&&child.name==='title'),titleText=childTitle?.children.filter((child):child is string=>typeof child==='string').join('').trim(),name=a[nameAttribute]??titleText??id;
      const properties:Record<string,JsonValue>={name:name||id,svg:{tag:node.name,attributes:{...node.attributes},transform:[...transform],sourcePath,tolerance}};features.push({type:'Feature',id,properties,geometry:planarSubpathsGeometry(paths,rule,node.name==='line'?false:fill)});elements.push({id,tag:node.name,sourcePath,transform,vertexCount:flattened.value.vertexCount});
    }
    for(const child of node.children)if(typeof child!=='string'){if(shapeTags.has(node.name)&&child.name!=='title'&&child.name!=='desc'||(node.name==='title'||node.name==='desc'))fail('SVG_CHILD_UNSUPPORTED','Unsupported nested SVG geometry or text element.','svg.'+node.name);walk(child,transform,fill,rule);}
  }
  walk(root,identity,true,'nonzero');
  const a=attributes(root);let viewBox:Bounds|undefined;if(a.viewBox!==undefined){const v=numbers(a.viewBox,'svg.viewBox',4);if(v.length!==4||v[2]!<=0||v[3]!<=0)fail('INVALID_SVG_VIEWBOX','viewBox must specify x,y and positive width/height.','svg.viewBox');viewBox={left:v[0]!,top:v[1]!,right:v[0]!+v[2]!,bottom:v[1]!+v[3]!};}
  const length=(name:string):number|undefined=>{if(a[name]===undefined)return;const value=a[name]!.replace(/px$/,'').trim(),n=numbers(value,'svg.'+name,1);if(n.length!==1||n[0]!<0)fail('INVALID_SVG_DIMENSION','Viewport dimensions must be nonnegative source-unit/px numbers.','svg.'+name);return n[0]!;};
  const result=preparePlanarMap({type:'FeatureCollection',features},{source:options.source,maxVertices,maxFeatures});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);return freeze({map:result.value,sourceText:input,viewBox,viewport:{width:length('width'),height:length('height')},elements,tolerance});
});}
