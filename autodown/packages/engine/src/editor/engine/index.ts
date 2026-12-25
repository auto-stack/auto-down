// Editing engine barrel (plan 018 Phase 1-3) — UI-free core: session +
// undo/redo, input rules, IME composition protocol, host text diff, block
// host controller, and the command layer (insertTemplate / table ops /
// moveBlock / setBlockAttrs).
export { EditorEngine, type EngineChange, type EngineListener } from './editor-engine'
// plan 038 T1 — the Query/Embed data-loader channel (module slot + types).
export {
  setDataLoaders,
  getDataLoaders,
  withDataLoaders,
  type DataLoaders,
  type RunQueryFn,
  type LoadBlockFn,
  type QueryResultItem,
  type QueryResultEnvelope,
  type EmbeddedBlock,
} from './data-loaders'
export { INPUT_RULES, matchInputRule, inputRuleOps, applyRuleAttrs, fireRuleOn, type InputRule, type InputRuleResult } from './input-rules'
export { CompositionSession } from './composition'
export { diffToOp } from './text-diff'
export { BlockHostController, isEditableLeaf } from './host-controller'
export { createEditorAdapter, type EditorAdapter, type ChainLike } from './tiptap-adapter'
export {
  insertTemplate,
  replaceSelection,
  focusBlock,
  tableAddRow,
  tableDeleteRow,
  tableAddColumn,
  tableDeleteColumn,
  moveBlock,
  setBlockAttrs,
  tableAddRowTree,
  tableAddColumnTree,
  ensureBlockAnchor,
  generateAnchorId,
  toggleMark,
  setLink,
  marksInRange,
} from './commands'
export { toggleMarkOnSpans, setLinkOnSpans, marksAtRange, normalizeSpans } from './marks'
export {
  enterInItem,
  backspaceAtItemStart,
  indentItem,
  outdentItem,
  enterInQuote,
  exitQuote,
} from './list-commands'
export {
  computeSourceEnter,
  applySourceEnter,
  isInsideFencedCodeBlock,
  type SourceEnterEdit,
} from './source-list-continue'
export {
  buildLosslessRichModel,
  applyLosslessRichEdit,
  applyLosslessRichRangeEdit,
  applyVersionedSrcPatch,
  diffSpanTextUtf8,
  lineNumberAtByte,
  detectDocumentEol,
  toggleTaskItemPatch,
  insertListItemAfterPatch,
  insertBlockAfterPatch,
  deleteBlockPatch,
  duplicateBlockPatch,
  moveBlockPatch,
  convertBlockTypePatch,
  toggleInlineMarkPatch,
  editCodeBlockLangPatch,
  editCodeBlockBodyPatch,
  editCalloutTypePatch,
  editTableCellPatch,
  addTableRowPatch,
  addTableColPatch,
  type DocFormat,
  type EditableSpanBlockKind,
  type LosslessBlockKind,
  type BlockInsertKind,
  type BlockConvertKind,
  type InlineMarkKind,
  type EditableTextSpan,
  type ProtectedSpan,
  type LosslessBlockPart,
  type LosslessListItem,
  type LosslessQuoteLine,
  type LosslessCalloutMeta,
  type LosslessBlockquoteMeta,
  type LosslessCodeBlockMeta,
  type LosslessTableCell,
  type LosslessTableRow,
  type LosslessTableMeta,
  type LosslessRichBlock,
  type LosslessRichModel,
  type LosslessRichEditResult,
  type VersionedPatchApplyResult,
} from './lossless-rich-patch'
export {
  clampUtf16Boundary,
  utf8ByteToUtf16,
  utf16ToUtf8Byte,
  sourceRangeToUtf16,
  utf16RangeToSource,
  clampDirectionalRange,
  findLiteralMatchesInSource,
  computeSingleReplacePatch,
  computeNonOverlappingReplaceAllPatches,
  type SourceByteRange,
  type Utf16Range,
  type DirectionalOffsetRange,
  type SourceMatch,
  type FindMatchesResult,
  type SourceReplacePatch,
  type ReplaceAllPlan,
  type SingleReplacePlan,
} from './selection-map'
export {
  ParseSession,
  fastByteLength,
  fastSourceVersion,
  type ParseMode,
  type ParseResult,
  type ParseSessionStats,
  type CancelHandle,
} from './parse-cache'
export {
  extractDocumentOutline,
  resolveAnchorTargets,
  type OutlineFormat,
  type OutlineHeading,
  type OutlineBlockAnchor,
  type DocumentOutline,
  type AnchorCandidate,
  type AnchorResolutionStatus,
  type AnchorResolution,
} from './outline'
