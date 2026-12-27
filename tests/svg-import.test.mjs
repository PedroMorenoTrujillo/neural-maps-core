import test from 'node:test';
import assert from 'node:assert/strict';
import {planMap,hitTestMap} from '../dist/index.js';
import {sourceCoordinateToPixel,pixelToSourceCoordinate} from '../dist/plan.js';
import {importSvgMap,parseSvgTransform} from '../dist/svg-import.js';
const source={title:'Original authored SVG',url:'local:',license:'Test',version:'1',attribution:'Authored shapes; not administrative boundaries'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const wrap=body=>'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 1000">'+body+'</svg>';
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} differs from ${b}`);

test('SVG import retains authored IDs, source text and planar coordinates with inherited transforms',()=>{
  const input='<?xml version="1.0" encoding="UTF-8"?>\n'+wrap('<title>Plan</title><g transform="translate(1000 2000) scale(2)"><path id="room" data-name="Room &amp; hall" d="M0 0H100V50H0Z"/><path id="boundary" fill="none" d="M0 100L100 100"/></g>'),result=unwrap(importSvgMap(input,{source}));
  assert.equal(result.map.coordinateSpace,'planar');assert.equal(result.map.features.length,2);assert.deepEqual(result.map.features.map(f=>f.id),['room','boundary']);assert.equal(result.map.features[0].name,'Room & hall');assert.equal(result.sourceText,input);assert.deepEqual(result.viewBox,{left:0,top:0,right:2000,bottom:1000});assert.deepEqual(result.map.features[0].geometry.coordinates[0],[[1000,2000],[1200,2000],[1200,2100],[1000,2100],[1000,2000]]);assert.deepEqual(result.elements[0].transform,[2,0,0,2,1000,2000]);assert.equal(result.map.features[1].geometry.type,'LineString');assert(Object.isFrozen(result.elements[0].transform));
  const frame=unwrap(planMap(result.map,{width:800,height:480})),p=sourceCoordinateToPixel(frame,[1100,2050]);assert.equal(hitTestMap(frame,p.x,p.y).id,'room');const coord=pixelToSourceCoordinate(frame,p.x,p.y);near(coord[0],1100);near(coord[1],2050);
});

test('all static primitive shapes import without generated identities or geographic interpretation',()=>{
  const input=wrap('<rect id="r" x="1000" y="2000" width="100" height="80"/><rect id="rounded" x="1200" y="2000" width="100" height="80" rx="10"/><circle id="c" cx="1500" cy="2050" r="40"/><ellipse id="e" cx="1700" cy="2050" rx="60" ry="30"/><polygon id="p" points="1000,2200 1100,2200 1050,2300"/><polyline id="open" fill="none" points="1200,2200 1250,2300 1300,2200"/><line id="l" x1="1400" y1="2200" x2="1500" y2="2300"/><rect id="zero" width="0" height="10"/>');
  const result=unwrap(importSvgMap(input,{source,tolerance:.1}));assert.equal(result.map.features.length,8);assert.deepEqual(result.map.features.map(f=>f.geometry?.type),['Polygon','Polygon','Polygon','Polygon','Polygon','LineString','LineString',undefined]);assert.equal(result.map.features.at(-1).geometry,null);assert.equal(result.elements.length,8);assert(result.elements[1].vertexCount>8);assert(result.elements[2].vertexCount>12);assert.equal(result.map.features[0].properties.svg.tag,'rect');assert.equal(result.map.features[0].properties.svg.attributes.width,'100');
});

test('winding rules, inline presentation and title names are parsed as inert metadata',()=>{
  const d='M0 0H100V100H0ZM25 25H75V75H25Z',result=unwrap(importSvgMap(wrap('<g fill-rule="evenodd"><path id="hole" d="'+d+'"><title>A &lt;literal&gt; room</title><desc>Original shape</desc></path><path id="solid" style="fill-rule:nonzero;fill:#ff0000" transform="translate(200)" d="'+d+'"/></g>'),{source}));
  assert.equal(result.map.features[0].geometry.coordinates.length,2);assert.equal(result.map.features[1].geometry.coordinates.length,1);assert.equal(result.map.features[0].name,'A <literal> room');assert.equal(result.map.features[1].properties.svg.attributes.style,'fill-rule:nonzero;fill:#ff0000');
  const frame=unwrap(planMap(result.map,{width:800,height:480})),hole=sourceCoordinateToPixel(frame,[50,50]),solid=sourceCoordinateToPixel(frame,[250,50]);assert.equal(hitTestMap(frame,hole.x,hole.y),undefined);assert.equal(hitTestMap(frame,solid.x,solid.y).id,'solid');
});

test('matrix lists preserve SVG multiplication order, rotations and skew',()=>{
  assert.deepEqual(unwrap(parseSvgTransform('translate(100 200) scale(2 3)')),[2,0,0,3,100,200]);const rotate=unwrap(parseSvgTransform('rotate(90 10 20)'));near(rotate[0],0);near(rotate[1],1);near(rotate[2],-1);near(rotate[3],0);near(rotate[4],30);near(rotate[5],10);const skew=unwrap(parseSvgTransform('skewX(45),skewY(0)'));near(skew[2],1);near(skew[1],0);
  for(const input of ['translate()','matrix(1 0 0 1 0)','rotate(1 2)','skewX(90)','translate(0),','translate(0),,scale(2)',',scale(2)','url(javascript:1)','scale(1e999)','scale(2) trailing'])assert.equal(parseSvgTransform(input).status,'invalid',input);
});

test('curve tolerance remains bounded after scaling and source paths remain intact',()=>{
  const d='M10 0A10 10 0 1 0 -10 0A10 10 0 1 0 10 0Z',result=unwrap(importSvgMap(wrap('<g transform="scale(10)"><path id="circle" d="'+d+'"/></g>'),{source,tolerance:.02})),ring=result.map.features[0].geometry.coordinates[0];
  for(let i=1;i<ring.length;i++){const a=ring[i-1],b=ring[i];assert(100-Math.hypot((a[0]+b[0])/2,(a[1]+b[1])/2)<=.02+1e-8);}assert.equal(result.elements[0].sourcePath,d);assert.equal(result.map.features[0].properties.svg.sourcePath,d);
  assert.equal(importSvgMap(wrap('<path id="a" transform="scale(1e12)" d="M0 0L1 0L0 1Z"/>'),{source,tolerance:1e-9}).diagnostic.code,'SVG_TRANSFORM_TOLERANCE');
});

test('scripts, external resources and unsupported shapes are rejected without executing XML',()=>{
  const cases=[['<script>alert(1)</script>','SVG_ELEMENT_UNSUPPORTED'],['<foreignObject id="x"/>','SVG_ELEMENT_UNSUPPORTED'],['<image id="x" href="https://example.test/a"/>','SVG_ELEMENT_UNSUPPORTED'],['<use id="x" href="#a"/>','SVG_ELEMENT_UNSUPPORTED'],['<style>path{fill:red}</style>','SVG_ELEMENT_UNSUPPORTED'],['<path id="x" onclick="alert(1)" d="M0 0L1 1"/>','SVG_ATTRIBUTE_UNSUPPORTED'],['<path id="x" fill="url(https://example.test/fill)" d="M0 0L1 1"/>','SVG_RESOURCE_UNSUPPORTED'],['<path id="x" style="fill:url(data:example)" d="M0 0L1 1"/>','SVG_STYLE_UNSUPPORTED'],['<path id="x" style="fill:expression(1)" d="M0 0L1 1"/>','SVG_STYLE_UNSUPPORTED'],['<path id="x" clip-path="url(#clip)" d="M0 0L1 1"/>','SVG_ATTRIBUTE_UNSUPPORTED']];
  for(const [body,code] of cases){const result=importSvgMap(wrap(body),{source});assert.equal(result.status,'invalid',body);assert.equal(result.diagnostic.code,code,body);}
  assert.equal(importSvgMap('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>'+wrap(''),{source}).diagnostic.code,'SVG_DECLARATION_UNSUPPORTED');assert.equal(importSvgMap(wrap('<title>&unknown;</title>'),{source}).diagnostic.code,'SVG_ENTITY_UNSUPPORTED');assert.equal(importSvgMap(wrap('<path id="a" d="M0 0L1 1"/>').replace('http://www.w3.org/2000/svg','https://wrong.test'),{source}).diagnostic.code,'SVG_NAMESPACE_UNSUPPORTED');
});

test('strict XML, identity and source geometry errors preserve a prior prepared map',()=>{
  const good=unwrap(importSvgMap(wrap('<path id="source" d="M0 0L10 0L0 10Z"/>'),{source})),before=JSON.stringify(good.map);
  for(const input of [wrap('<path d="M0 0L1 1"/>'),wrap('<path id="a" d="M0 0L1 1"/><path id="a" d="M1 1L2 2"/>'),wrap('<path id="a" id="b" d="M0 0L1 1"/>'),wrap('<g><path id="a" d="M0 0L1 1"/></bad>'),wrap('<path id="a"d="M0 0L1 1"/>'),wrap('<rect id="r" width="-1" height="1"/>'),wrap('<path id="a" transform="scale(0)" d="M0 0L1 0L0 1Z"/>'),wrap('<path id="a" d="M0 0L10 10L0 10L10 0Z"/>'),wrap('<path id="a" d="M0 0H10V10H0ZM5 -5H15V5H5Z"/>'),wrap('<path id="a" d="M0 0L1 1"/>')+'<svg/>'])assert.equal(importSvgMap(input,{source}).status,'invalid',input);
  assert.equal(JSON.stringify(good.map),before);assert.equal(good.map.features[0].id,'source');
  const custom=unwrap(importSvgMap(wrap('<path data-code="source-code" data-title="Authored" d="M0 0L1 1" fill="none"/>'),{source,idAttribute:'data-code',nameAttribute:'data-title'}));assert.equal(custom.map.features[0].id,'source-code');assert.equal(custom.map.features[0].name,'Authored');
});

test('SVG budgets bound XML, geometry, characters and nesting even for empty inputs',()=>{
  assert.equal(importSvgMap(wrap('<g><path id="a" d="M0 0L1 1"/></g>'),{source,maxElements:2}).diagnostic.code,'SVG_ELEMENT_LIMIT');assert.equal(importSvgMap(wrap('<g><path id="a" d="M0 0L1 1"/></g>'),{source,maxXmlDepth:2}).diagnostic.code,'SVG_DEPTH_LIMIT');assert.equal(importSvgMap(wrap('<path id="a" d="M0 0L1 1"/>'),{source,maxVertices:1}).diagnostic.code,'PATH_VERTEX_LIMIT');assert.equal(importSvgMap(wrap('<path id="a" d="M0 0L1 1"/><path id="b" d="M0 0L1 1"/>'),{source,maxFeatures:1}).diagnostic.code,'FEATURE_LIMIT');assert.equal(importSvgMap(wrap(''),{source,maxCharacters:5}).diagnostic.code,'SVG_CHARACTER_LIMIT');assert.equal(importSvgMap(wrap(''),{source,maxCommands:Infinity}).status,'invalid');assert.equal(importSvgMap(wrap(''),{source,extra:true}).diagnostic.code,'UNKNOWN_SVG_OPTION');
  const empty=unwrap(importSvgMap('<svg width="800px" height="400"/>',{source}));assert.deepEqual(empty.viewport,{width:800,height:400});assert.equal(empty.map.features.length,0);assert.equal(empty.map.coordinateSpace,'planar');assert.equal(empty.sourceText,'<svg width="800px" height="400"/>');
});

test('affine transforms preserve order, defaults and source units', () => {
  const cases = [
    ['  ', [1, 0, 0, 1, 0, 0]],
    ['translate(2e1) , scale(-2)', [-2, 0, 0, -2, 20, 0]],
    ['matrix(1, 0, 0, 1, 2, 3)', [1, 0, 0, 1, 2, 3]],
    ['rotate(90)', [0, 1, -1, 0, 0, 0]],
    ['rotate(90 2 3)', [0, 1, -1, 0, 5, 1]],
    ['skewY(45)', [1, 1, 0, 1, 0, 0]],
  ];
  for (const [input, expected] of cases) {
    const transform = unwrap(parseSvgTransform(input));
    assert.equal(transform.length, 6);
    transform.forEach((part, index) => {
      assert.ok(Math.abs(part - expected[index]) < 1e-12, input);
    });
  }
});

test('malformed and unbounded transforms return the precise diagnostic', () => {
  const cases = [
    [null, 'SVG_TRANSFORM_LIMIT'],
    ['translate(0) '.repeat(129), 'SVG_TRANSFORM_LIMIT'],
    [', scale(1)', 'INVALID_SVG_TRANSFORM'],
    ['scale(1),', 'INVALID_SVG_TRANSFORM'],
    ['scale(1), ,translate(2)', 'INVALID_SVG_TRANSFORM'],
    ['translate(1', 'INVALID_SVG_TRANSFORM'],
    ['translate()', 'INVALID_SVG_TRANSFORM'],
    ['translate(1 2 3)', 'INVALID_SVG_TRANSFORM'],
    ['scale()', 'INVALID_SVG_TRANSFORM'],
    ['scale(1 2 3)', 'INVALID_SVG_TRANSFORM'],
    ['rotate(45 10)', 'INVALID_SVG_TRANSFORM'],
    ['skewX(15 30)', 'INVALID_SVG_TRANSFORM'],
    ['skewY(90)', 'SVG_TRANSFORM_RANGE'],
    ['matrix(1 0 0 1 2)', 'SVG_TRANSFORM_RANGE'],
    ['matrix(1 0 0 1 2 3 4)', 'SVG_NUMBER_LIMIT'],
    ['translate(,1)', 'INVALID_SVG_NUMBER_LIST'],
    ['translate(1,,2)', 'INVALID_SVG_NUMBER_LIST'],
    ['translate(1px)', 'INVALID_SVG_NUMBER_LIST'],
    ['translate(1e309)', 'PLANAR_COORDINATE_RANGE'],
    ['translate(-1e13)', 'PLANAR_COORDINATE_RANGE'],
    ['translate(1e12) translate(1)', 'SVG_TRANSFORM_RANGE'],
  ];
  for (const [input, code] of cases) {
    const result = parseSvgTransform(input);
    assert.equal(result.status, 'invalid', String(input).slice(0, 40));
    assert.equal(result.diagnostic.code, code, String(input).slice(0, 40));
  }
});

test('SVG geometry preserves decoded names and reports invalid dimensions and nesting', () => {
  const svg = '\uFEFF<?xml version="1.0" encoding="UTF-8"?>' +
    '<!-- source --> <svg viewBox="0 0 20 10" width="20px" height="10">' +
    '<g fill="none" style="stroke: black; ">' +
    '<path id="ridge" d="M0 0L20 10"><title>&lt;Pico&gt; &amp; &quot;A&quot;&#32;&apos;&#x42;</title>' +
    '<desc>Camino abierto</desc></path></g></svg>';
  const imported = unwrap(importSvgMap(svg, { source }));
  assert.deepEqual(imported.viewBox, { left: 0, top: 0, right: 20, bottom: 10 });
  assert.deepEqual(imported.viewport, { width: 20, height: 10 });
  assert.equal(imported.map.features[0].name, '<Pico> & "A" \'B');
  assert.equal(imported.map.features[0].geometry.type, 'LineString');

  const cases = [
    ['<svg viewBox="0 0 0 10"/>', 'INVALID_SVG_VIEWBOX'],
    ['<svg viewBox="0 0 10 -1"/>', 'INVALID_SVG_VIEWBOX'],
    ['<svg viewBox="0 0 10"/>', 'INVALID_SVG_VIEWBOX'],
    ['<svg width="-1"/>', 'INVALID_SVG_DIMENSION'],
    ['<svg height=""/>', 'INVALID_SVG_DIMENSION'],
    ['<svg><title>&#0;</title></svg>', 'INVALID_SVG_ENTITY'],
    ['<svg><title>&#xD800;</title></svg>', 'INVALID_SVG_ENTITY'],
    ['<svg><title>&#x110000;</title></svg>', 'INVALID_SVG_ENTITY'],
    ['<svg><title>&#xFFFF;</title></svg>', 'INVALID_SVG_ENTITY'],
    ['<svg><title><desc>Texto</desc></title></svg>', 'SVG_CHILD_UNSUPPORTED'],
    ['<svg><g>Texto</g></svg>', 'SVG_TEXT_UNSUPPORTED'],
    ['<svg><svg/></svg>', 'SVG_ELEMENT_UNSUPPORTED'],
    ['<svg><g style="opacity"/></svg>', 'SVG_STYLE_UNSUPPORTED'],
    ['<svg><g style="opacity:"/></svg>', 'SVG_STYLE_UNSUPPORTED'],
    ['<svg><g fill-rule="inherit"/></svg>', 'INVALID_FILL_RULE'],
  ];
  for (const [input, code] of cases) {
    const result = importSvgMap(input, { source });
    assert.equal(result.status, 'invalid', input);
    assert.equal(result.diagnostic.code, code, input);
  }
});
