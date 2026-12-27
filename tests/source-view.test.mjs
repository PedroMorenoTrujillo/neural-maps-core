import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  createMapCatalog,getMapSourceView,prepareMap,planMap,createProjection,getMapFeature,
  getMapView,insetForCoordinate,hitTestMap,mapInsetAt,mapViewPixel,pixelToLonLat,pixelToProjected,
  projectedToPixel,sourceCoordinateToPixel,withInsetCamera,withMapCamera,zoomCamera,fitMapBounds,
} from '../dist/index.js';

const source={title:'View fixture',url:'local:',version:'1',license:'Test',attribution:'Synthetic geometry'};
const square=(left,bottom,width,height)=>[[left,bottom],[left+width,bottom],[left+width,bottom+height],[left,bottom+height],[left,bottom]];
const area=(id,rings)=>({type:'Feature',id,properties:{name:'Original '+id,value:23},geometry:{type:'Polygon',coordinates:rings}});
const featureCollection=features=>({type:'FeatureCollection',features});
const outline=coordinates=>({type:'Polygon',coordinates});
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} should be near ${b}`);
const viewport={x:60,y:60,width:32,height:30};
const main=area('main-land',[square(-4,-4,8,8)]);
const island=area('island',[square(45,-3,5,6),square(46,-1,1,2)]);
const excluded=area('outside-selector',[square(60,9,3,3)]);
const selection=outline([[[40,-10],[66,-10],[40,16],[40,-10]]]);

test('source recommendations preserve declared projection, nonrectangular inset and source properties at each size',()=>{
  const metadata={
    projection:{name:'EqualEarth',rotation:[20]},
    center:[-20,0],
    insetOptions:{relativeTo:'plotBox',units:'percent',borderWidth:2},
    insets:[
      {id:'detail',geoBounds:selection,field:outline([[[60,60],[92,60],[60,90],[60,60]]]),projection:{name:'WebMercator'}},
    ],
  };
  const raw={...featureCollection([main,island,excluded]),'hc-recommended-mapview':metadata};
  const prepared=ok(prepareMap(raw,{source}));
  const recommendation=ok(getMapSourceView(prepared));
  assert(Object.isFrozen(recommendation.original.insets[0].geoBounds.coordinates[0]));
  assert(!Object.isFrozen(metadata.insets[0]));
  assert.deepEqual(recommendation.center,[-20,0]);
  assert.equal(recommendation.projection.name,'equalEarth');
  near(createProjection(recommendation.projection).forward(recommendation.center)[0],0);
  assert.deepEqual(recommendation.insets[0].viewport,{...viewport,units:'percent'});
  assert.equal(recommendation.insets[0].borderWidth,2);
  const snapshot=JSON.stringify(prepared);
  metadata.projection.rotation[0]=105;
  metadata.insets[0].field.coordinates[0][1][0]=250;
  assert.equal(recommendation.projection.rotation[0],-20);

  for(const [width,height] of [[800,480],[220,180]]){
    const frame=ok(planMap(prepared,{width,height,projection:recommendation.projection,insets:recommendation.insets}));
    const inset=frame.insets[0];
    assert.equal(inset.shape,'polygon');
    assert.equal(inset.frame.projection,'mercator');
    near(inset.field[1].x,inset.frame.width);
    near(inset.field[2].y,inset.frame.height);
    assert.equal(inset.frame.baseFeatures.length,1);
    assert.equal(inset.frame.baseFeatures[0].id,'island');
    assert.equal(inset.frame.baseFeatures[0].properties,prepared.features[1].properties);
    assert.equal(inset.frame.baseFeatures[0].properties.value,23);
    assert.equal(inset.frame.baseFeatures[0].value,null);
    assert.equal(getMapFeature(frame,'outside-selector','main').polygons.length,1);
    assert.equal(getMapFeature(frame,'island','main').polygons.length,0);
    assert.equal(frame.vertexCount,prepared.vertexCount);
    assert.equal(mapInsetAt(frame,inset.bounds.right-1,inset.bounds.bottom-1),undefined);
  }
  assert.equal(JSON.stringify(prepared),snapshot);
  assert.equal(ok(planMap(prepared,{width:640,height:400})).insets.length,0);
});

test('selected TopoJSON object recommendation takes precedence and unsupported settings are explicit',()=>{
  const rootView={projection:{name:'Miller'}},objectView={projection:{name:'EqualEarth'},zoom:2};
  const raw={type:'Topology',arcs:[],objects:{
    first:{type:'GeometryCollection',geometries:[{id:'first',type:'Point',coordinates:[2,3]}],'hc-recommended-mapview':objectView},
    second:{type:'GeometryCollection',geometries:[{id:'second',type:'Point',coordinates:[4,5]}]},
  },'hc-recommended-mapview':rootView};
  const first=ok(getMapSourceView(ok(prepareMap(raw,{source,objectName:'first'}))));
  assert.equal(first.projection.name,'equalEarth');
  assert.equal(first.sourceZoom,2);
  assert.equal(first.warnings[0].path,'source.hc-recommended-mapview.zoom');
  const second=ok(getMapSourceView(ok(prepareMap(raw,{source,objectName:'second'}))));
  assert.equal(second.projection.name,'miller');
  const noRecommendation=ok(prepareMap(featureCollection([island]),{source}));
  assert.equal(ok(getMapSourceView(noRecommendation)),undefined);
  let reads=0;
  const invalid={projection:{get name(){reads++;return 'EqualEarth';}}};
  const rejected=prepareMap({...featureCollection([main]),'hc-recommended-mapview':invalid},{source});
  assert.equal(rejected.diagnostic.code,'ACCESSOR_NOT_SUPPORTED');
  assert.equal(reads,0);
  const unsupported=ok(prepareMap({...featureCollection([main]),'hc-recommended-mapview':{projection:{name:'Unknown'}}},{source}));
  assert.equal(getMapSourceView(unsupported).diagnostic.code,'UNSUPPORTED_SOURCE_VIEW_PROJECTION');
});

test('geographic inset polygons respect holes, dateline and ambiguous ownership',()=>{
  const retained=area('inside-hole',[square(176,-1,2,2)]);
  const moved=area('across',[square(-178,-1,2,2)]);
  const geometry=outline([[[169,-8],[-169,-8],[-169,8],[169,8],[169,-8]],square(174,-3,5,6)]);
  const map=ok(prepareMap(featureCollection([main,retained,moved]),{source}));
  const inset={id:'across-seam',geoPolygon:geometry,viewport};
  const frame=ok(planMap(map,{width:800,height:480,insets:[inset]}));
  assert.equal(insetForCoordinate(frame,[177,0]),undefined);
  assert.equal(insetForCoordinate(frame,[-177,0]),inset.id);
  assert.equal(insetForCoordinate(frame,[180,1]),inset.id);
  assert.equal(insetForCoordinate(frame,[-180,1]),inset.id);
  assert.deepEqual(frame.insets[0].frame.baseFeatures.map(x=>x.id),['across']);
  assert.equal(frame.baseFeatures[1].polygons.length,1);
  assert.equal(frame.baseFeatures[2].polygons.length,0);
  assert.equal(planMap(map,{width:800,height:480,insets:[inset,{...inset,id:'duplicate'}]}).diagnostic.code,'AMBIGUOUS_INSET');
});

test('catalogue insets accept explicit geographic polygon selectors and projection options',()=>{
  const entry={id:'synthetic',title:'Synthetic map',format:'geojson',source:{...source,url:'map.json'},urls:['map.json'],sha256:'a'.repeat(64),bytes:400,count:{features:3,positions:20},resolution:'test',coordinateSpace:'geographic',bounds:[-4,-4,63,12],insets:[{id:'detail',viewport,geoPolygon:selection,projection:{name:'mercator',centralMeridian:46}}]};
  const catalog=ok(createMapCatalog([entry]));
  const options=catalog.entries[0].insets;
  assert(!Object.isFrozen(entry.insets[0]));
  assert(Object.isFrozen(options[0].geoPolygon.coordinates[0]));
  const map=ok(prepareMap(featureCollection([main,island,excluded]),{source}));
  const frame=ok(planMap(map,{width:640,height:400,insets:options}));
  assert.equal(frame.insets[0].frame.projection,'mercator');
  assert.equal(frame.insets[0].frame.baseFeatures[0].id,'island');
});

test('projected and pixel units roundtrip through independent calibrated views, without clamping outside the globe',()=>{
  const data=ok(prepareMap(featureCollection([main,island]),{source}));
  const frame=ok(planMap(data,{width:300,height:180,projection:'equirectangular',insets:[
    {id:'detail',featureIds:['island'],viewport:{x:5,y:55,width:16,height:32},projection:{name:'mercator',centralMeridian:47}},
  ]}));
  const root=ok(withMapCamera(frame,{zoom:2,panX:31,panY:-13}));
  const moved=ok(withInsetCamera(root,'detail',{zoom:1.5,panX:2,panY:2}));
  for(const [id,coord] of [['main',[2,1]],['detail',[49,0]]]){
    const model=getMapView(moved,id).projectionModel;
    const projected=model.forward(coord);
    const pixel=projectedToPixel(moved,projected,id);
    const sourcePixel=sourceCoordinateToPixel(moved,coord,id);
    near(pixel.x,sourcePixel.x);near(pixel.y,sourcePixel.y);
    const back=pixelToProjected(moved,pixel.x,pixel.y,id);
    near(back[0],projected[0]);near(back[1],projected[1]);
    const geographic=pixelToLonLat(moved,pixel.x,pixel.y,id);
    near(geographic[0],coord[0]);near(geographic[1],coord[1]);
  }
  const point=sourceCoordinateToPixel(frame,[49,0]);
  assert.equal(mapInsetAt(frame,point.x,point.y).id,'detail');
  const back=pixelToProjected(frame,point.x,point.y);
  near(back[0],getMapView(frame,'detail').projectionModel.forward([49,0])[0]);
  assert.equal(hitTestMap(frame,point.x,point.y).id,'island');
  assert.equal(pixelToProjected(frame,NaN,0),undefined);
  assert.equal(projectedToPixel(frame,[NaN,0]),undefined);
  assert.equal(pixelToProjected(frame,0,0,'missing'),undefined);
  assert.equal(projectedToPixel(frame,[0,0],'missing'),undefined);

  const globe=ok(planMap(data,{width:640,height:400,projection:{name:'orthographic',rotation:[15,20,5]}}));
  const outside=projectedToPixel(globe,[1.1,0]);
  near(pixelToProjected(globe,outside.x,outside.y)[0],1.1);
  assert.equal(pixelToLonLat(globe,outside.x,outside.y),undefined);
});

test('extreme zoom bounds keep the anchor fixed, validate descriptors and reject unrepresentable projected fits',()=>{
  const data=ok(prepareMap(featureCollection([main]),{source}));
  const options={width:800,height:480,projection:'equirectangular',zoomLimits:[.000001,1_000_000]};
  const frame=ok(planMap(data,options));
  const target=[.25,-.125],pixel=sourceCoordinateToPixel(frame,target);
  const tiny=ok(withMapCamera(frame,zoomCamera(frame,Number.MIN_VALUE,pixel)));
  assert.equal(tiny.camera.zoom,.000001);
  near(sourceCoordinateToPixel(tiny,target).x,pixel.x);
  near(sourceCoordinateToPixel(tiny,target).y,pixel.y);
  const large=ok(withMapCamera(frame,zoomCamera(frame,Number.MAX_VALUE,pixel)));
  assert.equal(large.camera.zoom,1_000_000);
  near(sourceCoordinateToPixel(large,target).x,pixel.x);
  near(sourceCoordinateToPixel(large,target).y,pixel.y);
  assert.deepEqual(zoomCamera(large,2,pixel),large.camera);
  assert.throws(()=>zoomCamera(frame,2,{x:Number.MAX_VALUE,y:Number.MAX_VALUE}),/representable/);
  const fit=fitMapBounds(frame,{left:Number.MAX_VALUE/2,top:1,right:Number.MAX_VALUE,bottom:2},{space:'projected'});
  assert.equal(fit.diagnostic.code,'INVALID_BOUNDS');
  let reads=0;
  const limits=[1,2];
  Object.defineProperty(limits,1,{get(){reads++;return 2;}});
  assert.equal(planMap(data,{...options,zoomLimits:limits}).diagnostic.code,'INVALID_ARRAY');
  assert.equal(reads,0);
});

test('thin ring anchors lie inside a filled span beyond the centroid and grid, even in large planar source units',()=>{
  const offset=10_000_000;
  const raw=featureCollection([area('thin-frame',[square(offset,offset,100,100),square(offset+.01,offset+.01,99.98,99.98)])]);
  const data=ok(prepareMap(raw,{source,coordinateSpace:'planar'}));
  const frame=ok(planMap(data,{width:900,height:360}));
  const region=frame.baseFeatures[0];
  const ring=region.polygons[0];
  const point=region.anchor;
  assert(point);
  assert(point.x>ring.bounds.left&&point.x<ring.bounds.right);
  assert(point.y>ring.bounds.top&&point.y<ring.bounds.bottom);
  const holeLeft=Math.min(...ring.holes[0].map(point=>point.x)),holeRight=Math.max(...ring.holes[0].map(point=>point.x));
  const holeTop=Math.min(...ring.holes[0].map(point=>point.y)),holeBottom=Math.max(...ring.holes[0].map(point=>point.y));
  assert(point.x<holeLeft||point.x>holeRight||point.y<holeTop||point.y>holeBottom);
  assert.equal(hitTestMap(frame,point.x,point.y).id,'thin-frame');
  assert.equal(hitTestMap(frame,(holeLeft+holeRight)/2,(holeTop+holeBottom)/2),undefined);
});


test('reversed shared TopoJSON borders have identical projected samples and remain aligned at high zoom',()=>{
  const start=[12.123456789,45.14265382],end=[20.764321987,58.8765432109];
  const topology={type:'Topology',arcs:[
    [start,end],
    [end,[7,59],[7,45],start],
    [start,[24,45],[24,59],end],
  ],objects:{districts:{type:'GeometryCollection',geometries:[
    {type:'Polygon',id:'west',arcs:[[0,1]]},
    {type:'Polygon',id:'east',arcs:[[-1,2]]},
  ]}}};
  const map=ok(prepareMap(topology,{source,objectName:'districts'}));
  const steps=Math.ceil(Math.max(end[0]-start[0],end[1]-start[1])/2);
  for(const projection of ['equalEarth','mercator',{name:'lambertConformalConic',parallels:[40,64],centralMeridian:15}]){
    const frame=ok(planMap(map,{width:801,height:547,projection,zoomLimits:[.25,65536]}));
    const borderA=frame.baseFeatures[0].polygons[0].outer.slice(0,steps+1);
    const borderB=frame.baseFeatures[1].polygons[0].outer.slice(0,steps+1).reverse();
    assert.deepEqual(borderA,borderB);
    assert.equal(borderA.length,steps+1);
    const moved=ok(withMapCamera(frame,{zoom:4096,panX:240.5,panY:-131.05}));
    const west=getMapFeature(moved,'west','main');
    const east=getMapFeature(moved,'east','main');
    assert.deepEqual(west.polygons[0].outer.slice(0,steps+1),east.polygons[0].outer.slice(0,steps+1).reverse());
    const coords=west.path.split('Z')[0].slice(1).split('L').map(pair=>pair.split(',').map(Number));
    west.polygons[0].outer.forEach((point,index)=>{
      assert(Math.abs(point.x-coords[index][0])<=.000501);
      assert(Math.abs(point.y-coords[index][1])<=.000501);
    });
  }
});
