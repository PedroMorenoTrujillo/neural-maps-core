import type {FlowPartCut} from './types.js';
/** Internal sampling provenance, never a new source route or administrative identity. */
export interface TrackedLinePart<T> {readonly points:readonly T[];readonly sourceRange:readonly [number,number];readonly startCut:FlowPartCut;readonly endCut:FlowPartCut;}
