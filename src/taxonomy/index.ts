export {
  computeSmartCompletions,
  normalizeTaxonomyText,
  splitHighlightSegments,
  type CompletionBadgeTone,
  type CompletionCandidate,
  type CompletionMatchKind,
  type CompletionResultItem,
  type HighlightRange,
  type HighlightSegment,
  type SmartCompletionOptions,
  type SmartCompletionOutput,
} from './taxonomyCompletion';

export {
  emitTaxonomyChanged,
  subscribeTaxonomyChanged,
  type TaxonomyDomain,
} from './taxonomyEvents';

export {
  buildTagCompletionCandidates,
  createTagSafely,
  deleteUnusedTagsAndNotify,
  loadGlobalTagCatalog,
  mergeTagsAndNotify,
  mergeTagsIntoNameAndNotify,
  removeTagsFromImagesAndNotify,
  renameTagSafely,
  type GlobalTagCatalog,
  type GlobalTagSuggestionItem,
  type RenameTagResult,
} from './tagTaxonomyService';

export {
  buildGroupCategoryCandidates,
  buildGroupCategorySections,
  buildGroupNameCandidates,
  composeGroupCategoryCatalog,
  createGroupValidated,
  hasSameIpGroupNameConflict,
  loadGroupCategoryCatalog,
  loadGroupNameSuggestionCatalog,
  renameOrMergeGroupCategoryAndNotify,
  updateGroupValidated,
  type GroupCategoryBucketSection,
  type GroupCategoryCatalog,
  type GroupNameCandidatePayload,
  type GroupNameSuggestionCatalog,
} from './groupTaxonomyService';
