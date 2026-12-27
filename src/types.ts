import type {PointSymbol} from './symbols.js';
import type {MapColorAxis,ResolvedMapColorAxis} from './color-axes.js';
export type Position = readonly [number, number];
export type CoordinateSpace='geographic'|'planar';
export type Ring = readonly Position[];
export type Geometry =
  | Readonly<{type:'Point'; coordinates:Position}>
  | Readonly<{type:'MultiPoint'|'LineString'; coordinates:readonly Position[]}>
  | Readonly<{type:'MultiLineString'|'Polygon'; coordinates:readonly Ring[]}>
  | Readonly<{type:'MultiPolygon'; coordinates:readonly (readonly Ring[])[]}>
  | Readonly<{type:'GeometryCollection'; geometries:readonly Geometry[]}>;
export interface SourceMetadata {readonly title:string; readonly url:string; readonly license:string; readonly version:string; readonly attribution:string;}
export interface MapDiagnostic {readonly code:string; readonly message:string; readonly path:string;}
export type MapResult<T> = Readonly<{status:'ok'; value:T}> | Readonly<{status:'invalid'; diagnostic:MapDiagnostic}>;
export type JsonValue = null|boolean|number|string|readonly JsonValue[]|{readonly [key:string]:JsonValue};
export interface MapFeature {readonly properties:Readonly<Record<string,JsonValue>>;readonly id:string; readonly name:string; readonly geometry:Geometry|null;}
export interface PreparedMap {readonly coordinateSpace:CoordinateSpace;readonly schema:'neural-map-data/1'; readonly features:readonly MapFeature[]; readonly source:SourceMetadata; readonly vertexCount:number; readonly format:'geojson'|'topojson'|'planar';}
export interface PrepareMapOptions {readonly coordinateSpace?:CoordinateSpace;readonly idProperty?:string; readonly nameProperty?:string; readonly objectName?:string; readonly source:SourceMetadata; readonly maxVertices?:number; readonly maxFeatures?:number;}
export type ProjectionName = 'equirectangular'|'mercator'|'equalEarth'|'miller'|'lambertConformalConic'|'orthographic'|(string&{});
export type Vector3=readonly [number,number,number];
export interface ProjectionOptions {readonly name:ProjectionName;readonly rotation?:readonly [number,number,number];readonly centralMeridian?:number;readonly parallels?:readonly [number,number];readonly latitudeLimit?:number;readonly parameters?:Readonly<Record<string,JsonValue>>;}
export type ProjectionInput=ProjectionName|ProjectionOptions|Projection;
export interface ProjectionDefinition {readonly coordinateSpace?:CoordinateSpace;readonly forward:(point:Position)=>Position;readonly inverse:(point:Position)=>Position|undefined;readonly clip?:'antimeridian'|'hemisphere'|'none';readonly visible?:(point:Position)=>boolean;readonly view3D?:(point:Position)=>Vector3;readonly bounds?:Bounds;}
export type ProjectionFactory=(options:Readonly<ProjectionOptions>)=>ProjectionDefinition;
export interface Projection {readonly coordinateSpace:CoordinateSpace;readonly schema:'neural-map-projection/1';readonly name:ProjectionName;readonly key:string;readonly options:Readonly<ProjectionOptions>;readonly clip:'antimeridian'|'hemisphere'|'none';readonly bounds:Bounds|undefined;readonly forward:(point:Position)=>Position;readonly inverse:(point:Position)=>Position|undefined;readonly visible:(point:Position)=>boolean;}

export interface MapCamera {readonly zoom:number; readonly panX:number; readonly panY:number;}
export interface MapDatum {readonly featureId:string; readonly value:number|null;}
/** Immutable measurement source; construct with prepareMapData, never a shape assertion. */
export interface PreparedMapData {readonly schema:'neural-map-measurements/1';readonly rows:readonly MapDatum[];}
export interface MapMarker {readonly coordinateSpace?:CoordinateSpace;readonly id:string; readonly name:string; readonly coordinate:Position; readonly value?:number;}
export interface ColorStop {readonly offset:number;readonly color:string;}
export interface ColorClass {readonly from?:number;readonly to?:number;readonly color:string;readonly name?:string;}
export interface ColorScale {readonly domain?:readonly [number,number];readonly colors?:readonly [string,string];readonly stops?:readonly ColorStop[];readonly classes?:readonly ColorClass[];readonly type?:'linear'|'logarithmic';readonly reversed?:boolean;readonly missingColor?:string;}
/** value controls bubble size; colorValue is an independent, optional original measurement (zero/null/omitted stay distinct). */
export interface ClusterLabelStyle {readonly color?:string;readonly fontSize?:number;readonly offset?:Position;}
export interface ClusterLabelOptions extends ClusterLabelStyle {readonly enabled?:boolean;}
/** Explicit styles are renderer-independent; className is an optional presentation hook. */
export interface PointPresentation {readonly className?:string;/** Built-in count label only; general map labels remain independent. */readonly clusterLabel?:false|ClusterLabelStyle;}
export interface PointAppearance {readonly className?:string;readonly symbol?:PointSymbol;readonly rotation?:number;/** Explicit pixel radius is supported only for regular points; bubble size is derived from value. */readonly radius?:number;readonly stroke?:string;readonly strokeWidth?:number;readonly opacity?:number;}
export interface PointDatum extends PointAppearance {readonly id:string;readonly name?:string;readonly coordinate:Position;readonly value?:number|null;readonly colorValue?:number|null;readonly color?:string;}
/** Offset in owning-view logical pixels. Source coordinates remain at the base position. */
export type PointPlacement=Readonly<{offset?:XY}>&(
  |Readonly<{type:'projected';coordinate:Position;projection:ProjectionInput}>
  |Readonly<{type:'region';id:string}>);
export type PositionedPointDatum=PointDatum|Readonly<Omit<PointDatum,'coordinate'>&{coordinate?:never;placement:PointPlacement}>;
export type PreparedPointPlacement=Readonly<{offset?:XY}>&(
  |Readonly<{type:'projected';coordinate:Position;projection:Projection}>
  |Readonly<{type:'region';id:string}>);
export interface PreparedPointDatum extends PointDatum {readonly placement?:PreparedPointPlacement;}
export interface PointPatch extends PointAppearance {readonly id:string;readonly name?:string;readonly coordinate?:Position;readonly value?:number|null;readonly colorValue?:number|null;readonly color?:string;}
/** Source-position fitting is opt-in. Numeric colors require colorScale; colorKey defaults to value. Explicit point.color, then explicit negativeColor override the scale. Cluster aggregates retain their zone/fixed palette. */
/** Radius in logical pixels, or a percent of the smaller owning viewport dimension. */
export type BubbleRadius=number|`${number}%`;
export interface PointLayerOptions {readonly coordinateSpace?:CoordinateSpace;readonly colorScale?:ColorScale;readonly colorKey?:'value'|'colorValue';readonly affectsMapView?:boolean;readonly symbol?:PointSymbol;readonly rotation?:number;readonly name?:string;readonly id:string;readonly type?:'point'|'bubble';readonly negativePolicy?:'reject'|'absolute'|'hide';readonly negativeColor?:string;readonly radius?:number;readonly minRadius?:BubbleRadius;readonly maxRadius?:BubbleRadius;/** Below-threshold values follow negativePolicy; raw measurements remain unchanged. */readonly sizeThreshold?:number;/** Defaults to true for negativePolicy:absolute, false otherwise. */readonly sizeByAbsoluteValue?:boolean;/** Domain in threshold-relative sizing coordinates; absolute distances when sizeByAbsoluteValue. */readonly sizeDomain?:readonly [number,number];readonly sizeBy?:'area'|'radius';readonly color?:string;readonly opacity?:number;readonly stroke?:string;readonly strokeWidth?:number;readonly maxPoints?:number;readonly cluster?:ClusterOptions;}
/** Owned, validated, immutable point data. Construct with preparePointLayer. */
export interface PreparedPointLayer {readonly coordinateSpace:CoordinateSpace;readonly colorScale:ColorScale|undefined;readonly colorKey:'value'|'colorValue';readonly colorDomain:readonly [number,number]|undefined;readonly colorSourceCount:number;readonly affectsMapView:boolean;readonly symbol:PointSymbol;readonly rotation:number;readonly name:string;readonly schema:'neural-map-points/1';readonly id:string;readonly type:'point'|'bubble';readonly negativePolicy:'reject'|'absolute'|'hide';readonly negativeColor:string|undefined;readonly regionData:readonly RegionBubbleDatum[]|undefined;readonly points:readonly PreparedPointDatum[];readonly radius:number;readonly minRadius:BubbleRadius;readonly maxRadius:BubbleRadius;readonly sizeThreshold:number;readonly sizeByAbsoluteValue:boolean;/** Derived sizing coordinates. */readonly sizeDomain:readonly [number,number]|undefined;/** Original source extrema, including hidden below-threshold values. */readonly sizeValueDomain:readonly [number,number]|undefined;readonly sizeBy:'area'|'radius';readonly color:string;readonly opacity:number;readonly stroke:string;readonly strokeWidth:number;readonly cluster:NormalizedClusterOptions;}
export interface PlannedPoint extends XY,PointPresentation {/** Derived cluster presentation only, in this planned view’s pixels. Source coordinate/member IDs remain unchanged. */readonly clusterAnchor?:XY;readonly clusterOffset?:XY;readonly placement?:PreparedPointPlacement;readonly colorValue:number|null|undefined;readonly symbol:PointSymbol;readonly rotation:number;readonly viewId?:string;readonly id:string;readonly layerId:string;readonly name:string;readonly coordinate:Position;readonly value:number|null;readonly radius:number;readonly color:string;readonly opacity:number;readonly stroke:string;readonly strokeWidth:number;readonly memberIds:readonly string[];readonly count:number;}
export interface PointLayerFrame {readonly coordinateSpace:CoordinateSpace;/** Conservative source resource hint; may stay true in empty/clustered/subset views. */readonly hasImageSymbols:boolean;readonly colorScale:ColorScale|undefined;readonly colorKey:'value'|'colorValue';readonly colorDomain:readonly [number,number]|undefined;readonly colorSourceCount:number;readonly name:string;readonly id:string;readonly type:'point'|'bubble';readonly points:readonly PlannedPoint[];readonly totalCount:number;readonly visibleCount:number;readonly drawCount:number;readonly clustered:boolean;readonly clusterAlgorithm:ClusterAlgorithm|undefined;}
export interface MapRegionStyle {readonly id:string;readonly value:number|null;readonly availability:'value'|'null'|'absent';readonly color:string;}
export interface MapLayout {readonly key:string;readonly features:readonly MapRegion[];}

/** Presentation only: source identities, measurements and default source fitting remain intact. */
export interface RegionVisibilityOptions {
 readonly mode?:'all'|'matched';
 readonly hiddenIds?:readonly string[];
 /** Optional whitelist. An explicit empty array hides every source region. */
 readonly visibleIds?:readonly string[];
}
/** A data-source or presentation slot; layer identity never shares a reserved string namespace. */
export type MapDrawTarget=Readonly<{kind:'source'|'labels'|'markers'}>|Readonly<{kind:'raster'|'area'|'tile'|'route'|'point';layerId:string}>;
/** Stable drawing order. Equal values retain the original family/source order. */
export interface MapLayerOrderEntry {readonly target:MapDrawTarget;readonly zIndex:number;}
/** DOM-free references only. index addresses the corresponding visible frame collection; source/labels/markers use 0. */
export interface MapStackEntry {readonly target:MapDrawTarget;readonly index:number;readonly zIndex:number;readonly order:number;}
/** Presentation membership only; original measurements and complete numeric domains remain intact. */
export interface HiddenColorClasses {readonly regions?:readonly number[];readonly layers?:Readonly<Record<string,readonly number[]>>;}
export interface MapPlanOptions {
  /** Display names by region ID. Geometry, joins and source properties stay unchanged. */
  readonly regionNames?:Readonly<Record<string,string>>;
  readonly colorAxes?:readonly MapColorAxis[];readonly hiddenColorClasses?:HiddenColorClasses;readonly layerOrder?:readonly MapLayerOrderEntry[];readonly regionVisibility?:RegionVisibilityOptions;readonly viewBounds?:Bounds;readonly viewGeometry?:PreparedMap;readonly insets?:readonly MapInsetOptions[];readonly rasterLayers?:readonly PreparedRasterLayer[];readonly hiddenLayers?:readonly string[];readonly width:number; readonly height:number; readonly projection?:ProjectionInput; readonly zoomLimits?:readonly [number,number];readonly camera?:MapCamera; readonly data?:readonly MapDatum[]|PreparedMapData; readonly markers?:readonly MapMarker[]; readonly tileLayers?:readonly PreparedTileLayer[];readonly areaLayers?:readonly PreparedAreaLayer[];readonly pointLayers?:readonly PreparedPointLayer[];readonly routeLayers?:readonly PreparedRouteLayer[]; readonly colorScale?:ColorScale; readonly padding?:number; readonly colors?:Readonly<Record<string,string>>;}
export interface XY {readonly x:number; readonly y:number;}
export interface Bounds {readonly left:number; readonly top:number; readonly right:number; readonly bottom:number;}
export interface ProjectedArc {readonly ring:number;readonly index:number;readonly center:XY;readonly radius:number;readonly start:number;readonly end:number;}
export interface ProjectedPolygon {readonly arcs?:readonly ProjectedArc[];readonly outer:readonly XY[]; readonly holes:readonly (readonly XY[])[]; readonly bounds:Bounds;}
export interface MapRegion {
  /** The class filter removed the thematic geometry only. Renderers may draw the corresponding
   * layout polygon as noninteractive geographic context. Never set for explicitly hidden regions. */
  readonly classHidden?:true;
  /** Immutable source metadata; properties.value is distinct from the applied scene value. */readonly properties?:Readonly<Record<string,JsonValue>>;readonly viewId?:string;readonly id:string; readonly name:string; readonly polygons:readonly ProjectedPolygon[]; readonly lines:readonly (readonly XY[])[]; readonly points:readonly XY[]; readonly path:string; readonly linePath:string; /** Optional source-only polygon strokes when the fill requires virtual clipping boundaries. */ readonly boundaryLines?:readonly (readonly XY[])[];readonly boundaryPath?:string;readonly value:number|null; readonly availability:'value'|'null'|'absent'; readonly color:string; readonly anchor:XY|undefined; readonly bounds:Bounds|undefined;}
export interface PlannedMarker extends XY {readonly coordinateSpace:CoordinateSpace;readonly id:string; readonly name:string; readonly coordinate:Position; readonly value?:number;}
export interface MapFrame {readonly colorAxes?:readonly ResolvedMapColorAxis[];/** Back-to-front metadata; raster and labels are hit-through, not query entities. */readonly stack:readonly MapStackEntry[];readonly coordinateSpace:CoordinateSpace;readonly insets:readonly MapInsetFrame[];readonly rasterLayers:readonly RasterLayerFrame[];readonly layers:readonly MapLayerInfo[];readonly schema:'neural-map-scene/1'; readonly width:number; readonly height:number; readonly projectionModel:Projection;readonly projection:ProjectionName; readonly cameraLimits:readonly [number,number];readonly camera:MapCamera; readonly features:readonly MapRegion[]; readonly baseFeatures:readonly MapRegion[]; readonly layout:MapLayout; readonly tileLayers:readonly TileLayerFrame[];readonly areaLayers:readonly AreaLayerFrame[];readonly pointLayers:readonly PointLayerFrame[];readonly routeLayers:readonly RouteLayerFrame[]; readonly viewTransform:Readonly<{scale:number;offsetX:number;offsetY:number}>; readonly markers:readonly PlannedMarker[]; readonly unmatchedDataIds:readonly string[]; readonly missingValueCount:number; readonly vertexCount:number; readonly source:SourceMetadata; readonly colorDomain:readonly [number,number]|undefined; readonly transform:Readonly<{scale:number;offsetX:number;offsetY:number}>;}

export interface JoinMapDataOptions {readonly joinBy?:string|readonly [string,string]|null;readonly valueKey?:string;}
export interface JoinedMapData {readonly data:readonly MapDatum[];readonly unmatchedKeys:readonly string[];}

export type RouteMarkerType='none'|'arrow'|'mushroom';
export type FlowPartCut='none'|'antimeridian'|'horizon';
/** Own ribbon presentation; weights and sourced centerline coordinates remain unchanged. */
export interface FlowBodyStyle {readonly shape?:'stroke'|'ribbon';readonly growTowards?:boolean;readonly fill?:string;readonly fillOpacity?:number;readonly stroke?:string;readonly strokeWidth?:number;readonly tolerance?:number;readonly maxVertices?:number;readonly maxWork?:number;}
export interface PreparedFlowBodyStyle extends FlowBodyStyle {readonly shape:'stroke'|'ribbon';readonly growTowards:boolean;readonly fillOpacity:number;readonly stroke:string;readonly strokeWidth:number;readonly tolerance:number;readonly maxVertices:number;readonly maxWork:number;}
export interface FlowBodyClip {readonly kind:'circle';readonly center:XY;readonly radius:number;}
export interface PlannedFlowBodyPart {readonly polygon:readonly XY[];readonly fillPath:string;readonly strokeLines:readonly (readonly XY[])[];readonly strokePath:string;readonly sourceRange:readonly [number,number];readonly startCut:FlowPartCut;readonly endCut:FlowPartCut;readonly bounds:Bounds|undefined;}
export interface PlannedFlowBody {readonly shape:'ribbon';readonly fillRule:'evenodd';readonly growTowards:boolean;readonly fill:string;readonly fillOpacity:number;readonly stroke:string;readonly strokeWidth:number;readonly inheritFill:boolean;readonly parts:readonly PlannedFlowBodyPart[];readonly clip:FlowBodyClip|undefined;readonly bounds:Bounds|undefined;readonly tolerance:number;readonly vertexCount:number;}
/** Pixel dimensions: width is perpendicular, height is depth. Positive offset retracts into the route. */
export interface RouteEndpointStyle {readonly type?:RouteMarkerType;readonly width?:number;readonly height?:number;readonly fill?:string;readonly stroke?:string;readonly strokeWidth?:number;readonly opacity?:number;readonly offset?:number;}
export interface RouteAppearance {/** Flow-only body presentation. */readonly body?:FlowBodyStyle;/** Per-row width is supported for lines, never weight-encoded flows. */readonly width?:number;readonly opacity?:number;readonly dash?:readonly number[];readonly dashOffset?:number;readonly lineCap?:'round'|'butt'|'square';readonly lineJoin?:'round'|'bevel'|'miter';readonly miterLimit?:number;readonly startMarker?:RouteEndpointStyle;readonly endMarker?:RouteEndpointStyle;}
export interface PreparedRouteEndpointStyle extends RouteEndpointStyle {readonly type:RouteMarkerType;}
export interface RouteDatum extends RouteAppearance {readonly colorValue?:number|null;readonly curvature?:number;readonly id:string;readonly name?:string;readonly coordinates:readonly Position[];readonly value?:number|null;readonly color?:string;}
/** Projected geometry fitting is opt-in (default false), excluding arrow/stroke pixels. curvature: auto opts complete flow links into a bounded, projection-based fan; row curvature overrides it. */
export interface RouteLayerOptions extends RouteAppearance {readonly coordinateSpace?:CoordinateSpace;readonly colorKey?:'value'|'colorValue';readonly colorScale?:ColorScale;readonly affectsMapView?:boolean;readonly name?:string;readonly id:string;readonly type?:'line'|'flow';readonly color?:string;readonly minWidth?:number;readonly maxWidth?:number;readonly valueDomain?:readonly [number,number];readonly curvature?:number|'auto';readonly markerEnd?:RouteMarkerType;readonly arrow?:boolean;}
export interface PreparedRouteLayer {readonly coordinateSpace:CoordinateSpace;readonly body:PreparedFlowBodyStyle;readonly dash:readonly number[];readonly dashOffset:number;readonly lineCap:'round'|'butt'|'square';readonly lineJoin:'round'|'bevel'|'miter';readonly miterLimit:number;readonly startMarker:PreparedRouteEndpointStyle;readonly endMarker:PreparedRouteEndpointStyle;readonly colorKey:'value'|'colorValue';readonly colorScale:ColorScale|undefined;readonly colorDomain:readonly [number,number]|undefined;readonly colorSourceCount:number;readonly affectsMapView:boolean;readonly name:string;readonly schema:'neural-map-routes/1';readonly id:string;readonly type:'line'|'flow';readonly routes:readonly RouteDatum[];readonly color:string;readonly width:number;readonly minWidth:number;readonly maxWidth:number;readonly valueDomain:readonly [number,number]|undefined;readonly curvature:number|'auto';readonly markerEnd:RouteMarkerType;readonly flowData:readonly FlowDatum[]|undefined;readonly arrow:boolean;readonly opacity:number;}
export interface QuadraticCurve {readonly start:XY;readonly control:XY;readonly end:XY;}
export interface PlannedRouteEndpoint {readonly type:'arrow'|'mushroom';readonly width:number;readonly height:number;readonly fill:string;readonly stroke:string;readonly strokeWidth:number;/** Local multiplier, combined with the route opacity by adapters. */readonly opacity:number;readonly offset:number;readonly inheritFill:boolean;readonly polygon:readonly XY[];readonly path:string;readonly bounds:Bounds|undefined;}
export interface PlannedRoute {readonly body:PlannedFlowBody|undefined;readonly startMarker:PlannedRouteEndpoint|undefined;readonly endMarker:PlannedRouteEndpoint|undefined;readonly dash:readonly number[];readonly dashOffset:number;readonly lineCap:'round'|'butt'|'square';readonly lineJoin:'round'|'bevel'|'miter';readonly miterLimit:number;readonly colorValue:number|null|undefined;readonly viewId?:string;readonly curves:readonly QuadraticCurve[];readonly id:string;readonly layerId:string;readonly name:string;readonly path:string;/** Compatibility alias of endMarker.polygon. */readonly markerPolygon:readonly XY[];/** Compatibility alias of endMarker.path. */readonly arrowPath:string;readonly color:string;readonly width:number;readonly opacity:number;readonly value:number|null;readonly lines:readonly (readonly XY[])[];/** Conservative visual bounds, including strokes/caps/joins/endpoints, distinct from source fitting. */readonly bounds:Bounds|undefined;}
export interface RouteLayerFrame {readonly coordinateSpace:CoordinateSpace;readonly colorKey:'value'|'colorValue';readonly colorScale:ColorScale|undefined;readonly colorDomain:readonly [number,number]|undefined;readonly colorSourceCount:number;readonly name:string;readonly id:string;readonly type:'line'|'flow';readonly routes:readonly PlannedRoute[];readonly totalCount:number;}

export type PointPainter=(x:number,y:number,radius:number,color:string,opacity:number,stroke:string,strokeWidth:number,count:number,symbol?:PointSymbol,rotation?:number,id?:string,name?:string,value?:number|null,colorValue?:number|null,presentation?:PointPresentation)=>void;

export interface AreaStyle {readonly stroke?:string;readonly strokeWidth?:number;readonly opacity?:number;readonly dash?:readonly number[];}
export interface AreaLayerOptions {readonly name?:string;readonly id:string;readonly data?:readonly MapDatum[];readonly colors?:Readonly<Record<string,string>>;readonly colorScale?:ColorScale;readonly style?:AreaStyle;readonly affectsMapView?:boolean;}
export interface GeoCellDatum {readonly id:string;readonly name?:string;readonly coordinate:Position;readonly value:number|null;}
export interface GeoHeatmapOptions extends AreaLayerOptions {readonly source:SourceMetadata;readonly colSize?:number;readonly rowSize?:number;}
export interface PreparedAreaLayer {readonly name:string;readonly schema:'neural-map-areas/1';readonly id:string;readonly kind:'area'|'geoheatmap';readonly map:PreparedMap;readonly values:readonly MapDatum[];readonly colors:Readonly<Record<string,string>>;readonly colorScale:ColorScale;readonly style:Required<AreaStyle>;readonly affectsMapView:boolean;readonly cellData:readonly GeoCellDatum[]|undefined;readonly cellSize?:readonly [number,number];}
export interface AreaLayerFrame {readonly name:string;readonly id:string;readonly kind:'area'|'geoheatmap';readonly features:readonly MapRegion[];readonly style:Required<AreaStyle>;readonly colorDomain:readonly [number,number]|undefined;readonly unmatchedDataIds:readonly string[];readonly source:SourceMetadata;}
export interface AreaHit {readonly viewId?:string;readonly layerId:string;readonly feature:MapRegion;}

export type TileShape='hexagon'|'circle'|'diamond'|'square';
/** Logical pixels or a percentage of the largest uniform radius that fits the tile. */
export type TileCornerRadius=number|`${number}%`;
export interface TileDatum {readonly id:string;readonly name?:string;readonly x:number;readonly y:number;readonly value?:number|null;readonly color?:string;readonly borderRadius?:TileCornerRadius;}
export interface TileLayerOptions {readonly name?:string;readonly id:string;readonly shape?:TileShape;readonly orientation?:'flat'|'pointy';readonly gap?:number;readonly padding?:number;readonly colorScale?:ColorScale;readonly style?:AreaStyle;readonly source:SourceMetadata;readonly borderRadius?:TileCornerRadius;/** Permit interaction with absent and null values. Defaults to true. */readonly nullInteraction?:boolean;}
export interface PreparedTileLayer {readonly name:string;readonly schema:'neural-map-tiles/1';readonly id:string;readonly shape:TileShape;readonly orientation:'flat'|'pointy';readonly gap:number;readonly padding:number;readonly data:readonly TileDatum[];readonly colorScale:ColorScale;readonly style:Required<AreaStyle>;readonly source:SourceMetadata;readonly borderRadius:TileCornerRadius;readonly nullInteraction:boolean;}
export interface TilePoint extends XY {readonly viewId?:string;readonly id:string;readonly layerId:string;readonly name:string;readonly value:number|null;readonly availability:'absent'|'null'|'value';readonly interactive:boolean;readonly color:string;readonly radius:number;readonly shape:TileShape;readonly polygon:readonly XY[];readonly path:string;readonly bounds:Bounds;readonly borderRadius?:number;}
export interface TileLayerFrame {readonly name:string;readonly id:string;readonly shape:TileShape;readonly points:readonly TilePoint[];readonly style:Required<AreaStyle>;readonly source:SourceMetadata;readonly colorDomain:readonly [number,number]|undefined;}

export interface FitBoundsOptions {readonly space?:'pixels'|'projected';readonly padding?:number;readonly maxZoom?:number;}

export type ClusterAlgorithm='grid'|'kmeans'|'optimizedKmeans'|'auto'|'custom';
export interface ClusterInputPoint extends XY {readonly id:string;readonly coordinate:Position;}
export interface ClusterContext {readonly scale:number;readonly distance:number;readonly iterations:number;}
export type CustomClusterAlgorithm=(points:readonly ClusterInputPoint[],context:ClusterContext)=>readonly (readonly string[])[];
export interface ClusterMarkerStyle extends PointAppearance {readonly color?:string;}
export interface ClusterZone {readonly marker?:ClusterMarkerStyle;readonly label?:false|ClusterLabelOptions;readonly from:number;readonly to?:number;readonly radius?:number;readonly color?:string;}
export interface ClusterOverlapOptions {readonly gap?:number;readonly maxDisplacement?:number;readonly iterations?:number;readonly maxWork?:number;}
export interface ClusterOptions {readonly marker?:ClusterMarkerStyle;readonly noiseStyle?:ClusterMarkerStyle;readonly label?:false|ClusterLabelOptions;readonly allowOverlap?:boolean;readonly overlap?:ClusterOverlapOptions;readonly enabled:boolean;readonly algorithm?:ClusterAlgorithm;readonly cellSize?:number;readonly minPoints?:number;readonly distance?:number;readonly iterations?:number;readonly threshold?:number;readonly zones?:readonly ClusterZone[];readonly customAlgorithm?:CustomClusterAlgorithm;}
export interface NormalizedClusterOptions {readonly marker?:ClusterMarkerStyle;readonly noiseStyle?:ClusterMarkerStyle;readonly label?:false|ClusterLabelOptions;readonly allowOverlap:boolean;readonly overlap:Required<ClusterOverlapOptions>|undefined;readonly enabled:boolean;readonly algorithm:ClusterAlgorithm;readonly cellSize:number;readonly minPoints:number;readonly distance:number;readonly iterations:number;readonly threshold:number;readonly zones:readonly ClusterZone[];readonly customAlgorithm:CustomClusterAlgorithm|undefined;}

export interface MapLayerInfo {readonly id:string;readonly name:string;readonly type:'point'|'bubble'|'line'|'flow'|'area'|'geoheatmap'|'tilemap'|'raster';readonly visible:boolean;readonly color:string;readonly totalCount:number;}

export type FlowEndpoint=Position|string|Readonly<{layerId:string;id:string}>;
export interface FlowDatum extends RouteAppearance {readonly colorValue?:number|null;readonly id:string;readonly name?:string;readonly from:FlowEndpoint;readonly to:FlowEndpoint;readonly weight?:number|null;readonly color?:string;readonly curvature?:number;}
export interface FlowLayerOptions extends RouteLayerOptions {readonly pointLayers?:readonly PreparedPointLayer[];}
export interface RegionBubbleDatum extends PointAppearance {readonly id?:string;readonly featureId:string;readonly value:number|null;readonly colorValue?:number|null;readonly color?:string;}
export interface RegionBubbleResult {readonly layer:PreparedPointLayer;readonly unmatchedFeatureIds:readonly string[];readonly unanchoredFeatureIds:readonly string[];}

/** Raster source tiles are independent of vector source identities. */
export interface RasterLayerOptions {readonly id:string;readonly name?:string;readonly urlTemplate:string;readonly source:SourceMetadata;readonly subdomains?:readonly string[];readonly minZoom?:number;readonly maxZoom?:number;readonly tileSize?:number;readonly opacity?:number;readonly maxTiles?:number;readonly wrapX?:boolean;}
export interface PreparedRasterLayer {readonly schema:'neural-map-raster/1';readonly id:string;readonly name:string;readonly urlTemplate:string;readonly source:SourceMetadata;readonly subdomains:readonly string[];readonly minZoom:number;readonly maxZoom:number;readonly tileSize:number;readonly opacity:number;readonly maxTiles:number;readonly wrapX:boolean;}
export interface RasterTile {readonly key:string;readonly url:string;readonly z:number;readonly column:number;readonly row:number;readonly worldColumn:number;readonly x:number;readonly y:number;readonly size:number;}
export interface RasterLayerFrame {readonly id:string;readonly name:string;readonly tiles:readonly RasterTile[];readonly zoom:number;readonly opacity:number;readonly source:SourceMetadata;}

export interface CsvOptions {readonly skipEmptyLines?:boolean;readonly delimiter?:string;readonly header?:boolean;readonly maxRows?:number;readonly maxColumns?:number;readonly maxChars?:number;}
export interface DataTable {readonly columns:readonly string[];readonly rows:readonly (readonly string[])[];}
export interface MapCsvOptions extends CsvOptions {readonly idColumn?:string|number;readonly valueColumn?:string|number;readonly mapKey?:string;readonly decimalPoint?:'.'|',';}
export interface CsvMapData extends JoinedMapData {readonly table:DataTable;}

export interface GeographicBounds {readonly west:number;readonly east:number;readonly south:number;readonly north:number;}
export interface InsetViewport {readonly x:number;readonly y:number;readonly width:number;readonly height:number;readonly units?:'percent'|'pixels';}
/** Explicit source-component placement. Geographic selectors place whole components by interior anchor. */
export interface MapInsetOptions {
  readonly id:string;readonly name?:string;readonly featureIds?:readonly string[];readonly geoBounds?:GeographicBounds;
  /** A WGS84 polygon selector with optional holes, intersected with any ID and bounds selectors. */
  readonly geoPolygon?:Readonly<{type:'Polygon';coordinates:readonly Ring[]}>;
  readonly viewport:InsetViewport;readonly viewBounds?:Bounds;readonly projection?:ProjectionInput;readonly camera?:MapCamera;readonly zoomLimits?:readonly [number,number];readonly padding?:number;
  readonly shape?:'rectangle'|'ellipse';readonly field?:readonly XY[];readonly fieldUnits?:'percent'|'pixels';
  readonly background?:string;readonly borderColor?:string;readonly borderWidth?:number;
}
export interface MapInsetFrame {readonly id:string;readonly name:string;readonly bounds:Bounds;readonly field:readonly XY[];readonly shape:'rectangle'|'ellipse'|'polygon';readonly background:string;readonly borderColor:string;readonly borderWidth:number;readonly frame:MapFrame;}
