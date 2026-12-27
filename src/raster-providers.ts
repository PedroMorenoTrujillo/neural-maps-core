import type {MapResult,PreparedRasterLayer,RasterLayerOptions} from './types.js';
import {prepareRasterLayer} from './raster.js';
import {attempt,fail,freeze,record} from './validation.js';

export type RasterProviderName='osm'|'thunderforest'|'esri'|'stamen'|'usgs'|'limaLabs';
export interface RasterProviderCredit {readonly text:string;readonly url:string;}
export interface RasterProviderTheme {
  readonly id:string;readonly title:string;readonly minZoom:number;readonly maxZoom:number;
  readonly defaultMaxZoom:number;readonly tileSize:number;readonly retina:boolean;
  readonly credits:readonly RasterProviderCredit[];
  readonly authentication?:RasterProviderInfo['authentication'];
  readonly policyURL?:string;
}
export interface RasterProviderInfo {
  readonly id:RasterProviderName;readonly title:string;readonly status:'documented'|'unavailable';
  /** Default authentication, unless explicitly overridden by the selected theme. */
  readonly authentication:'none'|'apiKey'|'apiKey-or-domain';readonly defaultTheme:string|undefined;
  readonly themes:readonly RasterProviderTheme[];readonly documentationURL:string;readonly policyURL:string;
  readonly reviewed:string;readonly notes:readonly string[];
}
export interface ProviderRasterLayerOptions extends Pick<RasterLayerOptions,'id'|'name'|'minZoom'|'maxZoom'|'opacity'|'maxTiles'|'wrapX'> {
  readonly provider:RasterProviderName;readonly theme?:string;readonly apiKey?:string;
  /** Domain authentication must already be configured with Stadia Maps. */
  readonly auth?:'apiKey'|'domain';readonly retina?:boolean;
}
const reviewed='2026-11-20';
const osmCredit={text:'© OpenStreetMap contributors',url:'https://www.openstreetmap.org/copyright'};
const osmPolicy='https://operations.osmfoundation.org/policies/tiles/';
const hotPolicy='https://www.openstreetmap.fr/usage/';
const topoPolicy='https://opentopomap.org/about';
const thunderCredits=[{text:'© Thunderforest',url:'https://www.thunderforest.com/'},osmCredit];
const stadiaCredits=[{text:'© Stadia Maps',url:'https://stadiamaps.com/attribution/'},{text:'© Stamen Design',url:'https://stamen.com/'},{text:'© OpenMapTiles',url:'https://openmaptiles.org/'},osmCredit];
const esriCredits=[{text:'Powered by Esri',url:'https://www.esri.com/'},{text:'Sources: Esri, TomTom, Garmin, FAO, NOAA, USGS and the GIS User Community',url:'https://developers.arcgis.com/rest/static-basemap-tiles/'},osmCredit];
const theme=(id:string,title:string,maxZoom:number,credits:readonly RasterProviderCredit[],retina=false,tileSize=256,defaultMaxZoom=maxZoom):RasterProviderTheme=>({id,title,minZoom:0,maxZoom,defaultMaxZoom,tileSize,retina,credits});
const esriLegacyRoot='https://server.arcgisonline.com/ArcGIS/rest/services/';
const esriLegacy={
  'world-streets':{service:'World_Street_Map',title:'World Street Map',maxZoom:23,defaultMaxZoom:20,credit:'Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, OpenStreetMap contributors and the GIS User Community'},
  'world-topo':{service:'World_Topo_Map',title:'World Topographic Map',maxZoom:23,defaultMaxZoom:20,credit:'Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), OpenStreetMap contributors and the GIS User Community'},
  'world-imagery':{service:'World_Imagery',title:'World Imagery',maxZoom:23,defaultMaxZoom:20,credit:'Esri, Vantor, Earthstar Geographics and the GIS User Community'},
  'world-terrain':{service:'World_Terrain_Base',title:'World Terrain Base',maxZoom:13,defaultMaxZoom:13,credit:'Esri, USGS and NOAA'},
  'world-relief':{service:'World_Shaded_Relief',title:'World Shaded Relief',maxZoom:13,defaultMaxZoom:13,credit:'© Esri'},
  'world-physical':{service:'World_Physical_Map',title:'World Physical Map',maxZoom:8,defaultMaxZoom:8,credit:'US National Park Service'},
  'national-geographic':{service:'NatGeo_World_Map',title:'National Geographic World Map',maxZoom:16,defaultMaxZoom:16,credit:'National Geographic, Esri, Garmin, HERE, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA and increment P Corp.'},
  'world-light-gray':{service:'Canvas/World_Light_Gray_Base',title:'World Light Gray Base',maxZoom:23,defaultMaxZoom:16,credit:'Esri, HERE, Garmin, OpenStreetMap contributors and the GIS User Community'},
  'world-dark-gray':{service:'Canvas/World_Dark_Gray_Base',title:'World Dark Gray Base',maxZoom:23,defaultMaxZoom:16,credit:'Esri, HERE, Garmin, OpenStreetMap contributors and the GIS User Community'},
} as const;
const esriCurrent={
  streets:'Streets',navigation:'Navigation',outdoor:'Outdoor','light-gray':'Light gray','dark-gray':'Dark gray',
  'streets-night':'Streets Night','navigation-night':'Navigation Night',community:'Community','oceans-labels':'Oceans Labels',
  'imagery-labels':'Imagery Labels','human-geography':'Human Geography','human-geography-dark':'Human Geography Dark',
  nova:'Nova',midcentury:'Midcentury',newspaper:'Newspaper',
} as const;
const info=(id:RasterProviderName,title:string,authentication:RasterProviderInfo['authentication'],themes:readonly RasterProviderTheme[],documentationURL:string,policyURL:string,notes:readonly string[]):RasterProviderInfo=>({id,title,status:themes.length?'documented':'unavailable',authentication,defaultTheme:themes[0]?.id,themes,documentationURL,policyURL,reviewed,notes});
const catalogue:Readonly<Record<RasterProviderName,RasterProviderInfo>>=freeze({
  osm:info('osm','OpenStreetMap','none',[
    theme('standard','Standard',19,[osmCredit]),
    {...theme('hot','Humanitarian OpenStreetMap',19,[osmCredit,{text:'Style: Humanitarian OpenStreetMap Team; hosting: OpenStreetMap France',url:hotPolicy}]),policyURL:hotPolicy},
    {...theme('opentopomap','OpenTopoMap',17,[osmCredit,{text:'Elevation: SRTM; map style: © OpenTopoMap (CC BY-SA 3.0)',url:topoPolicy}]),policyURL:topoPolicy},
  ],osmPolicy,osmPolicy,[
    'Best-effort public service, without SLA. Visible attribution, valid Referer and HTTP caching are required; bulk downloads and prefetching are prohibited. Native clients require an identifying User-Agent.',
    'The Standard theme uses the canonical HTTPS host. HOT and OpenTopoMap have independent operators and usage terms. Review the selected theme policy before production use.'
  ]),
  thunderforest:info('thunderforest','Thunderforest','apiKey',[
    ['cycle','OpenCycleMap'],['transport','Transport'],['landscape','Landscape'],['outdoors','Outdoors'],['atlas','Atlas'],['transport-dark','Transport Dark'],['spinal-map','Spinal Map'],['pioneer','Pioneer'],['neighbourhood','Neighbourhood'],['mobile-atlas','Mobile Atlas'],['atlas-canvas','Atlas Canvas']
  ].map(([id,title])=>theme(id!,title!,22,thunderCredits,true)),'https://www.thunderforest.com/docs/map-tiles-api/','https://www.thunderforest.com/terms/',[
    'An account API key and appropriate plan are required. Bulk downloading requires a suitable plan. Keep both Thunderforest and OpenStreetMap linked attribution visible.',
    '@2x changes image density, not the geographic XYZ grid or logical tile size.'
  ]),
  esri:info('esri','Esri ArcGIS Basemaps','apiKey',[
    ...Object.entries(esriCurrent).map(([id,title])=>theme(id,title,22,esriCredits,false,512)),
    ...Object.entries(esriLegacy).map(([id,legacy]):RasterProviderTheme=>{
      const metadata=esriLegacyRoot+legacy.service+'/MapServer';
      return {...theme(id,legacy.title,legacy.maxZoom,[esriCredits[0]!,{text:legacy.credit,url:metadata}],false,256,legacy.defaultMaxZoom),authentication:'none',policyURL:'https://goto.arcgisonline.com/maps/'+legacy.service.split('/').at(-1)};
    }),
  ],'https://developers.arcgis.com/rest/static-basemap-tiles/','https://developers.arcgis.com/documentation/esri-and-data-attribution/',[
    'Current 512px static styles require an ArcGIS Location Platform account and an authorized access token/API key. The 256px World themes use public ArcGIS Online MapServer endpoints and may be in mature support.',
    'DeLorme World Base Map is unavailable (ArcGIS reports service not found). Its name is not aliased to a different map.',
    'Applications must display Esri branding and current style/data attribution. Review style metadata and attribution requirements for the deployed application; this static catalogue cannot enforce dynamic credits, logo, quota or account permissions.'
  ]),
  stamen:info('stamen','Stamen via Stadia Maps','apiKey-or-domain',[
    ['toner','Toner'],['toner-lite','Toner Lite'],['toner-background','Toner Background'],['toner-lines','Toner Lines'],['toner-labels','Toner Labels'],['terrain','Terrain'],['terrain-background','Terrain Background'],['terrain-lines','Terrain Lines'],['terrain-labels','Terrain Labels']
  ].map(([id,title])=>theme(id!,title!,20,stadiaCredits,true)).concat([theme('watercolor','Watercolor',16,stadiaCredits.filter(c=>c.text!=='© OpenMapTiles'))]),'https://docs.stadiamaps.com/guides/migrating-from-stamen-map-tiles/','https://docs.stadiamaps.com/attribution/',[
    'Stamen raster tiles are hosted by Stadia Maps. Configure an API key or explicitly select previously configured domain authentication. Production plan and attribution requirements still apply.',
    'Watercolor uses the original JPG tileset with known missing tiles, no retina variant, and recommended maximum zoom 16. The retired toner-hybrid raster endpoint is not exposed.'
  ]),
  usgs:info('usgs','USGS The National Map','none',[
    theme('topo','USGS Topo',23,[{text:'USGS The National Map; USGS Global Ecosystems; U.S. Census Bureau; USFS; Natural Earth; U.S. Department of State; NOAA',url:'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer'}],false,256,16),
    theme('imagery','USGS Imagery',23,[{text:'USDA, USGS The National Map: Orthoimagery',url:'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer'}],false,256,16),
    theme('imagery-topo','USGS Imagery Topo',23,[{text:'USGS The National Map: Orthoimagery and US Topo',url:'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer'}],false,256,16),
    theme('shaded-relief','USGS Shaded Relief',23,[{text:'USGS The National Map: 3D Elevation Program; USGS EROS: GMTED2010',url:'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer'}],false,256,16)
  ],'https://www.usgs.gov/faqs/what-are-base-map-services-or-urls-used-national-map','https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map',[
    'Designed for the United States and territories, with some global small-scale context; not a global detailed imagery service.',
    'Service metadata advertises LOD 0–23 but maxScale near 1:9,000 (zoom 16). The conservative default is 16; higher native levels require explicit opt-in and are not certified as available or more detailed.',
    'Review current service metadata and third-party restrictions. Alaska SPOT imagery is licensed and is not freely redistributable.'
  ]),
  limaLabs:info('limaLabs','LimaLabs (unavailable)','none',[],'https://wiki.openstreetmap.org/wiki/User:Lima_Mapper','https://wiki.openstreetmap.org/wiki/Lima_Labs',[
    'The operator site could not be reached at review. The OSM service listing reports nonworking URLs and apparent discontinuation in May 2026. No live endpoint, demo key or replacement is assumed; use prepareRasterLayer only for a separately verified service.'
  ])
});
export const rasterProviderNames:readonly RasterProviderName[]=freeze(['osm','thunderforest','esri','stamen','usgs','limaLabs']);
function providerInfo(provider:unknown):RasterProviderInfo {
  if(typeof provider!=='string'||!Object.hasOwn(catalogue,provider))fail('UNKNOWN_RASTER_PROVIDER','Select a documented raster provider.','provider');
  return catalogue[provider as RasterProviderName];
}
/** Immutable metadata only: no credentials, network requests or promise of live availability. */
export function getRasterProviderInfo(provider:RasterProviderName):MapResult<RasterProviderInfo>{return attempt(()=>providerInfo(provider));}
const allowed=new Set(['id','name','provider','theme','apiKey','auth','retina','minZoom','maxZoom','opacity','maxTiles','wrapX']);
function readOptions(options:unknown):Record<string,unknown>{
  // Reject unknown fields without echoing field names or accessor values into diagnostics.
  if(options&&typeof options==='object')for(const key of Object.keys(options))if(!allowed.has(key))fail('UNKNOWN_PROVIDER_OPTION','Provider options contain an unsupported field.','options');
  return record(options,'options');
}
function key(value:unknown):string {
  if(typeof value!=='string'||!value.length||value.length>2048||/[^\x21-\x7e]/.test(value))fail('INVALID_PROVIDER_KEY','Provide a nonempty printable API key without whitespace.','apiKey');
  const encoded=encodeURIComponent(value);
  if(encoded.length>1600)fail('INVALID_PROVIDER_KEY','The encoded API key exceeds the supported URL budget.','apiKey');
  return encoded;
}
/** Configure a branded raster model without fetching tiles or accepting provenance/host overrides. */
export function prepareProviderRasterLayer(options:ProviderRasterLayerOptions):MapResult<PreparedRasterLayer>{
  const configured=attempt(()=>{
    const o=readOptions(options),p=providerInfo(o.provider);
    if(p.status==='unavailable')fail('RASTER_PROVIDER_UNAVAILABLE','This provider has no currently verified live endpoint.','provider');
    const selected=o.theme===undefined?p.defaultTheme:o.theme,t=p.themes.find(t=>t.id===selected);
    if(p.id==='esri'&&selected==='delorme')fail('RASTER_THEME_UNAVAILABLE','This theme no longer has a verified live endpoint.','theme');
    if(!t)fail('UNKNOWN_RASTER_THEME','Select a supported theme for this provider.','theme');
    if(o.auth!==undefined&&o.auth!=='apiKey'&&o.auth!=='domain')fail('INVALID_PROVIDER_AUTH','Authentication must be apiKey or domain.','auth');
    if(o.retina!==undefined&&typeof o.retina!=='boolean')fail('INVALID_PROVIDER_RETINA','retina must be boolean.','retina');
    if(o.retina===true&&!t.retina)fail('UNSUPPORTED_PROVIDER_RETINA','This theme has no supported retina variant.','retina');
    let credential='';
    const authentication=t.authentication??p.authentication;
    if(authentication==='none'){
      if(o.apiKey!==undefined||o.auth!==undefined)fail('UNSUPPORTED_PROVIDER_AUTH','This public endpoint does not accept authentication options.','auth');
    }else if(o.auth==='domain'){
      if(authentication!=='apiKey-or-domain'||o.apiKey!==undefined)fail('INVALID_PROVIDER_AUTH','Domain authentication is only supported by Stadia without an API key.','auth');
    }else credential=key(o.apiKey);
    for(const field of ['minZoom','maxZoom'] as const){const n=o[field];if(n!==undefined&&(typeof n!=='number'||!Number.isInteger(n)||n<t.minZoom||n>t.maxZoom))fail('INVALID_PROVIDER_ZOOM','Zoom must remain within the documented native range.',''+field);}
    const retina=o.retina===true?'@2x':'';let urlTemplate:string;
    switch(p.id){
      case 'osm':{
        const host=t.id==='hot'?'https://a.tile.openstreetmap.fr/hot':t.id==='opentopomap'?'https://a.tile.opentopomap.org':'https://tile.openstreetmap.org';
        urlTemplate=host+'/{z}/{x}/{y}.png';
        break;
      }
      case 'thunderforest':urlTemplate='https://api.thunderforest.com/'+t.id+'/{z}/{x}/{y}'+retina+'.png?apikey='+credential;break;
      case 'esri':{
        const legacy=esriLegacy[t.id as keyof typeof esriLegacy];
        const style=t.id==='oceans-labels'?'oceans/labels':t.id==='imagery-labels'?'imagery/labels':t.id;
        urlTemplate=legacy
          ?esriLegacyRoot+legacy.service+'/MapServer/tile/{z}/{y}/{x}'
          :'https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/'+style+'/static/tile/{z}/{y}/{x}?token='+credential;
        break;
      }
      case 'stamen':urlTemplate='https://tiles.stadiamaps.com/tiles/stamen_'+t.id.replaceAll('-','_')+'/{z}/{x}/{y}'+retina+(t.id==='watercolor'?'.jpg':'.png')+(credential?'?api_key='+credential:'');break;
      case 'usgs':urlTemplate='https://basemap.nationalmap.gov/arcgis/rest/services/'+({topo:'USGSTopo',imagery:'USGSImageryOnly','imagery-topo':'USGSImageryTopo','shaded-relief':'USGSShadedReliefOnly'}[t.id])+'/MapServer/tile/{z}/{y}/{x}';break;
      default:return fail('RASTER_PROVIDER_UNAVAILABLE','This provider has no currently verified live endpoint.','provider');
    }
    const license=p.id==='osm'?(t.id==='standard'?'OpenStreetMap data ODbL; OSMF tile usage policy':t.id==='opentopomap'?'Map style CC BY-SA 3.0; OpenStreetMap data ODbL; see operator terms':'OpenStreetMap data ODbL; OpenStreetMap France hosting terms'):p.id==='usgs'?'USGS service terms; third-party imagery restrictions may apply':'Provider account, data licenses and usage terms apply';
    return {id:o.id,name:o.name,urlTemplate,source:{title:p.title+' — '+t.title,url:t.policyURL??p.policyURL,license,version:'Live service; provider definitions reviewed '+reviewed,attribution:t.credits.map(c=>c.text+' ('+c.url+')').join('; ')},minZoom:o.minZoom??t.minZoom,maxZoom:o.maxZoom??t.defaultMaxZoom,tileSize:t.tileSize,opacity:o.opacity,maxTiles:o.maxTiles,wrapX:o.wrapX} as RasterLayerOptions;
  });
  return configured.status==='ok'?prepareRasterLayer(configured.value):configured;
}
