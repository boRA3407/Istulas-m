export * from "./generated/api";
export * from "./generated/types";

// Operations that have both path and query params generate a Zod `<Op>Params` (path)
// in api.ts and a TS `<Op>Params` (query) in types/. Re-export the Zod values explicitly
// to resolve the TS2308 ambiguity.
export {
  GetStopDeparturesParams,
  GetStopScheduleParams,
  GetLineTimetableParams,
} from "./generated/api";
