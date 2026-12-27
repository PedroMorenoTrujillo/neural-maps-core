import type {Bounds,MapResult,XY} from './types.js';
import {createLabelCollisionIndex,labelInsideClip} from './label-collision.js';
import type {LabelClip} from './label-collision.js';
export type {LabelClip} from './label-collision.js';
export type LabelPosition='center'|'above'|'below'|'left'|'right';
export type LabelAlign='left'|'center'|'right';
export type LabelVerticalAlign='top'|'middle'|'bottom';
export interface LabelFont {readonly fontFamily?:string;readonly fontWeight?:'normal'|'bold';readonly fontStyle?:'normal'|'italic';}
export interface LabelTextRun extends LabelFont {readonly text:string;readonly fontSize?:number;readonly color?:string;}
export interface LabelRichText {readonly lines:readonly Readonly<{runs:readonly LabelTextRun[]}>[];}
export interface LabelConnector {readonly gap?:number;readonly minLength?:number;}
export interface LabelCandidate extends LabelFont {
 readonly id:string;readonly text:string;readonly anchor:XY;readonly priority?:number;
 readonly fontSize?:number;readonly lineHeight?:number;readonly offset?:XY;
 readonly positions?:readonly LabelPosition[];readonly distance?:number;
 /** Degrees about the attachment point. */
 readonly rotation?:number;readonly align?:LabelAlign;readonly verticalAlign?:LabelVerticalAlign;
 readonly richText?:LabelRichText;readonly connector?:LabelConnector;
}
export interface LabelLayoutOptions {
 readonly width:number;readonly height:number;readonly maxLabels?:number;
 readonly padding?:number;readonly allowOverlap?:boolean;readonly allowOutside?:boolean;
 readonly clip?:LabelClip;
 readonly maxVisits?:number;readonly maxComparisons?:number;readonly maxTextCharacters?:number;readonly maxTextRuns?:number;
 /** Optional host metrics. Existing two-argument callbacks remain compatible. */
 readonly measureText?:(text:string,fontSize:number,font?:Readonly<LabelFont>)=>number;
}
export interface PlacedLabelRun extends LabelTextRun,XY {readonly fontSize:number;readonly width:number;}
export interface PlacedLabelLine {readonly runs:readonly PlacedLabelRun[];readonly width:number;readonly height:number;}
export interface PlacedLabel extends XY {
 readonly id:string;readonly index:number;readonly text:string;readonly lines:readonly string[];
 readonly fontSize:number;readonly lineHeight:number;readonly bounds:Bounds;readonly position:LabelPosition;
 readonly rotation?:number;readonly align?:LabelAlign;readonly verticalAlign?:LabelVerticalAlign;
 readonly corners?:readonly XY[];readonly sourceAnchor?:XY;readonly renderedLines?:readonly PlacedLabelLine[];
 readonly connectorLine?:readonly XY[];
}
export interface LabelLayout {readonly labels:readonly PlacedLabel[];readonly candidateCount:number;readonly rejectedCount:number;readonly limitReached:boolean;}
const positions:readonly LabelPosition[]=['center','above','below','right','left'];
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const invalid=(message:string,path:string,code='INVALID_LABEL_LAYOUT'):MapResult<never>=>({status:'invalid',diagnostic:{code,message,path}});
const family=(v:unknown)=>v===undefined||typeof v==='string'&&v.length<=256&&!/[\u0000-\u001f\u007f]/.test(v);
const font=(v:LabelFont)=>family(v.fontFamily)&&(v.fontWeight===undefined||v.fontWeight==='normal'||v.fontWeight==='bold')&&(v.fontStyle===undefined||v.fontStyle==='normal'||v.fontStyle==='italic');
const budget=(v:unknown,fallback:number,hard:number)=>v===undefined?fallback:Number.isInteger(v)&&Number(v)>=0&&Number(v)<=hard?Number(v):undefined;
const boundsOf=(points:readonly XY[]):Bounds=>({left:Math.min(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.y)),right:Math.max(...points.map(p=>p.x)),bottom:Math.max(...points.map(p=>p.y))});
/** Deterministic estimate, not font shaping. Hosts can inject measured widths. */
export function estimateLabelWidth(text:string,fontSize:number):number {
 let units=0;for(const char of text){const code=char.codePointAt(0)!;if(/\p{Mark}/u.test(char)||code===0x200d||code===0xfe0f)continue;units+=/\s/u.test(char)?.33:code>=0x2e80?1:/[ilI.,'!:;|]/.test(char)?.3:/[MW@#%]/.test(char)?.9:.6;}return units*fontSize;
}
/** Own bounded screen-space planner, independent of source geometry and DOM APIs. */
export function layoutLabels(candidates:readonly LabelCandidate[],options:LabelLayoutOptions):MapResult<LabelLayout>{
 if(!options||!finite(options.width)||!finite(options.height)||options.width<=0||options.height<=0||options.width>10000||options.height>10000)return invalid('Expected viewport dimensions in (0, 10000].','options');
 const max=options.maxLabels??1000,padding=options.padding??2,maxVisits=budget(options.maxVisits,4_000_000,100_000_000),maxComparisons=budget(options.maxComparisons,1_000_000,10_000_000),maxCharacters=budget(options.maxTextCharacters,1_000_000,4_000_000),maxRuns=budget(options.maxTextRuns,100_000,200_000);
 if(!Number.isInteger(max)||max<0||max>10000||!finite(padding)||padding<0||padding>100||maxVisits===undefined||maxComparisons===undefined||maxCharacters===undefined||maxRuns===undefined)return invalid('Invalid label or work budget.','options');
 if(!Array.isArray(candidates)||candidates.length>100000)return invalid('At most 100000 label candidates are supported.','candidates');
 if(options.measureText!==undefined&&typeof options.measureText!=='function')return invalid('Expected a text measurement function.','options.measureText');
 for(const flag of['allowOverlap','allowOutside']as const)if(options[flag]!==undefined&&typeof options[flag]!=='boolean')return invalid('Expected a boolean.',`options.${flag}`);
 let clip:LabelClip|undefined;if(options.clip){const source=options.clip;if(source.type==='ellipse'){const b=source.bounds;if(!b||![b.left,b.top,b.right,b.bottom].every(finite)||b.right<=b.left||b.bottom<=b.top)return invalid('Invalid ellipse label field.','options.clip');clip={type:'ellipse',bounds:{...b}};}else if(source.type==='polygon'){if(!Array.isArray(source.points)||source.points.length<3||source.points.length>1024||source.points.some((p:XY)=>!p||!finite(p.x)||!finite(p.y)||Math.abs(p.x)>1e9||Math.abs(p.y)>1e9))return invalid('Invalid polygon label field.','options.clip');clip={type:'polygon',points:source.points.map((p:XY)=>({x:p.x,y:p.y}))};}else return invalid('Unknown label field.','options.clip');}
 const ids=new Set<string>(),prepared:LabelCandidate[]=[];let characters=0,runs=0;
 for(const[i,c]of candidates.entries()){
  if(!c||typeof c.id!=='string'||!c.id||c.id.length>2048||ids.has(c.id)||typeof c.text!=='string'||c.text.length>2048||!c.anchor||!finite(c.anchor.x)||!finite(c.anchor.y)||Math.abs(c.anchor.x)>1e9||Math.abs(c.anchor.y)>1e9||c.priority!==undefined&&!finite(c.priority)||c.fontSize!==undefined&&(!finite(c.fontSize)||c.fontSize<1||c.fontSize>256)||c.lineHeight!==undefined&&(!finite(c.lineHeight)||c.lineHeight<1||c.lineHeight>512)||c.distance!==undefined&&(!finite(c.distance)||c.distance<0||c.distance>10000)||c.offset!==undefined&&(!c.offset||!finite(c.offset.x)||!finite(c.offset.y)||Math.abs(c.offset.x)>1e9||Math.abs(c.offset.y)>1e9)||c.positions!==undefined&&(!Array.isArray(c.positions)||!c.positions.length||c.positions.length>5||c.positions.some((p:LabelPosition)=>!positions.includes(p)))||c.rotation!==undefined&&!finite(c.rotation)||c.align!==undefined&&!['left','center','right'].includes(c.align)||c.verticalAlign!==undefined&&!['top','middle','bottom'].includes(c.verticalAlign)||!font(c))return invalid('Invalid or duplicate label candidate.',`candidates[${i}]`);
  if(c.connector!==undefined&&(!c.connector||typeof c.connector!=='object'||[c.connector.gap,c.connector.minLength].some(v=>v!==undefined&&(!finite(v)||v<0||v>10000))))return invalid('Invalid source connector.',`candidates[${i}].connector`);
  let length=c.text.length;
  if(c.richText!==undefined){
   if(!c.richText||!Array.isArray(c.richText.lines)||!c.richText.lines.length||c.richText.lines.length>32)return invalid('Expected one to 32 structured text lines.',`candidates[${i}].richText`);
   length=c.richText.lines.length-1;let count=0;
   for(const line of c.richText.lines){if(!line||!Array.isArray(line.runs)||line.runs.length>64)return invalid('Expected bounded text runs.',`candidates[${i}].richText`);for(const run of line.runs){if(!run||typeof run.text!=='string'||/[\r\n]/.test(run.text)||!font(run)||run.fontSize!==undefined&&(!finite(run.fontSize)||run.fontSize<1||run.fontSize>256)||run.color!==undefined&&(typeof run.color!=='string'||!/^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(run.color)))return invalid('Invalid structured text run.',`candidates[${i}].richText`);length+=run.text.length;count++;}}
   if(count>64)return invalid('At most 64 text runs per label are supported.',`candidates[${i}].richText`);runs+=count;
  }
  if(length>2048)return invalid('At most 2048 text characters per label are supported.',`candidates[${i}].text`);characters+=length;if(characters>maxCharacters||runs>maxRuns)return invalid('Label text exceeds its aggregate budget.','candidates','LABEL_LAYOUT_BUDGET');ids.add(c.id);
  const copiedFont=(v:LabelFont)=>({fontFamily:v.fontFamily,fontWeight:v.fontWeight,fontStyle:v.fontStyle}),richText=c.richText?Object.freeze({lines:Object.freeze(c.richText.lines.map((line:Readonly<{runs:readonly LabelTextRun[]}>)=>Object.freeze({runs:Object.freeze(line.runs.map((run:LabelTextRun)=>Object.freeze({text:run.text,fontSize:run.fontSize,color:run.color,...copiedFont(run)})))})))}):undefined;
  prepared.push(Object.freeze({id:c.id,text:c.text,anchor:Object.freeze({x:c.anchor.x,y:c.anchor.y}),priority:c.priority,fontSize:c.fontSize,lineHeight:c.lineHeight,offset:c.offset?Object.freeze({x:c.offset.x,y:c.offset.y}):undefined,positions:c.positions?Object.freeze([...c.positions]):undefined,distance:c.distance,rotation:c.rotation,align:c.align,verticalAlign:c.verticalAlign,richText,connector:c.connector?Object.freeze({gap:c.connector.gap,minLength:c.connector.minLength}):undefined,...copiedFont(c)}));
 }
 let visits=0,comparisons=0,processed=0;const labels:PlacedLabel[]=[],workError=Symbol('work-budget'),visit=()=>{if(++visits>maxVisits)throw workError;},compare=()=>{if(++comparisons>maxComparisons)throw workError;},collision=createLabelCollisionIndex(visit,compare),ordered=prepared.map((candidate,index)=>({candidate,index})).sort((a,b)=>(b.candidate.priority??0)-(a.candidate.priority??0)||a.index-b.index),measure=options.measureText??estimateLabelWidth;
 try{for(const{candidate:c,index}of ordered){
  if(labels.length===max)break;visit();processed++;
  const lines=c.richText?c.richText.lines.map(line=>line.runs.map(run=>run.text).join('')):c.text.split(/\r\n|\n|\r/),text=c.richText?lines.join('\n'):c.text;if(!text.trim())continue;if(lines.length>32)return invalid('At most 32 lines per label are supported.',`candidates[${index}].text`);
  const fontSize=c.fontSize??11,lineHeight=c.lineHeight??fontSize*1.2,measuredLines:{width:number;height:number;runs:Omit<PlacedLabelRun,'x'|'y'>[]}[]=[];let width=0,height=0;
  for(let i=0;i<lines.length;i++){
   const sourceRuns=c.richText?.lines[i]!.runs??[{text:lines[i]!}],lineRuns:Omit<PlacedLabelRun,'x'|'y'>[]=[];let lineWidth=0,lineSize=lineHeight;
   for(const source of sourceRuns){const size=source.fontSize??fontSize,style:LabelFont={fontFamily:source.fontFamily??c.fontFamily,fontWeight:source.fontWeight??c.fontWeight,fontStyle:source.fontStyle??c.fontStyle};let measured:number;visit();try{measured=measure(source.text,size,Object.freeze(style));}catch{return invalid('Text measurement failed.','options.measureText');}if(!finite(measured)||measured<0||measured>1000000)return invalid('Text measurement must be a finite nonnegative width.','options.measureText');lineWidth+=measured;if(c.richText)lineSize=Math.max(lineSize,size*1.2);lineRuns.push({text:source.text,color:source.color,...style,fontSize:size,width:measured});}
   measuredLines.push({width:lineWidth,height:lineSize,runs:lineRuns});width=Math.max(width,lineWidth);height+=lineSize;
  }
  if(!c.richText)height=lineHeight*lines.length;
  const rotation=((c.rotation??0)%360+540)%360-180,align=c.align??'center',vertical=c.verticalAlign??'middle',ha=align==='left'?0:align==='right'?1:.5,va=vertical==='top'?0:vertical==='bottom'?1:.5,anchor={x:c.anchor.x+(c.offset?.x??0),y:c.anchor.y+(c.offset?.y??0)},distance=c.distance??4,angle=rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle),rotate=(x:number,y:number):XY=>({x:x*cos-y*sin,y:x*sin+y*cos});
  const makeCorners=(extra=0)=>[rotate(-width*ha-extra,-height*va-extra),rotate(width*(1-ha)+extra,-height*va-extra),rotate(width*(1-ha)+extra,height*(1-va)+extra),rotate(-width*ha-extra,height*(1-va)+extra)],relative=makeCorners(),envelope=boundsOf(relative);
  for(const position of c.positions??['center']){
   visit();const x=anchor.x+(position==='right'?distance-envelope.left:position==='left'?-distance-envelope.right:0),y=anchor.y+(position==='below'?distance-envelope.top:position==='above'?-distance-envelope.bottom:0),points=relative.map(p=>({x:p.x+x,y:p.y+y})),bounds=boundsOf(points);
   if(!options.allowOutside&&(bounds.left<0||bounds.top<0||bounds.right>options.width||bounds.bottom>options.height))continue;
   if(!options.allowOutside&&clip&&!labelInsideClip(points,clip,visit))continue;
   const padded=makeCorners(padding/2).map(p=>({x:p.x+x,y:p.y+y})),box={bounds:rotation?boundsOf(padded):{left:bounds.left-padding/2,top:bounds.top-padding/2,right:bounds.right+padding/2,bottom:bounds.bottom+padding/2},...(rotation?{corners:padded}:{})};if(!options.allowOverlap&&collision.overlaps(box))continue;
   const advanced=c.rotation!==undefined||c.align!==undefined||c.verticalAlign!==undefined||c.richText!==undefined||c.connector!==undefined;
   let details:Partial<PlacedLabel>={};if(advanced){let top=-height*va;const renderedLines=measuredLines.map(line=>{let left=-width*ha+(align==='left'?0:align==='right'?width-line.width:(width-line.width)/2);const runs=line.runs.map(run=>{const placed=Object.freeze({...run,x:x+left,y:y+top+line.height/2});left+=run.width;return placed;});top+=line.height;return Object.freeze({runs:Object.freeze(runs),width:line.width,height:line.height});});let connectorLine:readonly XY[]|undefined;
    if(c.connector){const dx=c.anchor.x-x,dy=c.anchor.y-y,u=dx*cos+dy*sin,v=-dx*sin+dy*cos,px=Math.max(-width*ha,Math.min(width*(1-ha),u)),py=Math.max(-height*va,Math.min(height*(1-va),v)),end=rotate(px,py),ex=x+end.x,ey=y+end.y,length=Math.hypot(ex-c.anchor.x,ey-c.anchor.y),gap=c.connector.gap??0;if(length>(c.connector.minLength??0)&&length>gap)connectorLine=Object.freeze([Object.freeze({x:c.anchor.x,y:c.anchor.y}),Object.freeze({x:ex-(ex-c.anchor.x)*gap/length,y:ey-(ey-c.anchor.y)*gap/length})]);}
    details={rotation,align,verticalAlign:vertical,corners:Object.freeze(points.map(p=>Object.freeze(p))),sourceAnchor:Object.freeze({...c.anchor}),renderedLines:Object.freeze(renderedLines),...(connectorLine?{connectorLine}:{})};
   }
   labels.push(Object.freeze({id:c.id,index,text,lines:Object.freeze(lines),fontSize,lineHeight,x,y,bounds:Object.freeze(bounds),position,...details}));if(!options.allowOverlap)collision.insert(box);break;
  }
 }}catch(error){if(error===workError)return invalid('Label collision planning exceeded its work budget.','options','LABEL_LAYOUT_BUDGET');return invalid('Unable to lay out labels.','candidates');}
 return{status:'ok',value:Object.freeze({labels:Object.freeze(labels),candidateCount:candidates.length,rejectedCount:candidates.length-labels.length,limitReached:processed<candidates.length})};
}
