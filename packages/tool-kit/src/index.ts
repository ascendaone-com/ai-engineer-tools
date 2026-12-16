export { classifyCommand, isVerificationCommand } from "./commandClassifier";
export { classifyGitAction, isReworkGitAction } from "./gitActionClassifier";
export { classifyBackgroundKind } from "./backgroundKind";
export { classifyWorkMilestone, classifyMcpWorkMilestone, invitesDebrief } from "./workMilestoneClassifier";
export { classifyReviewCommand, classifyReviewOutcome } from "./reviewClassifier";
export type { ReviewFacts } from "./reviewClassifier";
export { shellCommandFacts } from "./shellFacts";
export { autonomyBand } from "./autonomyBand";
export type { AutonomyBand } from "./autonomyBand";
export { classifyModelClass, PREMIUM_MODEL_CLASSES, isPremiumModelClass } from "./modelClassifier";
export { classifyEffortClass } from "./effortClassifier";
export { modelRouteFromSlug, modelRouteFromCodexProvider, claudeCodeModelRoute } from "./modelRoute";
export { readSentModelId, recordSentModelId, clearSentModelId, modelFieldsFor, withModelOnChange } from "./modelState";
export type { ModelFields } from "./modelState";
export { bucketLinesChanged, bucketDurationMs } from "./buckets";
export {
  isAfterHours,
  isOutsideBusinessHours,
  BUSINESS_DAY,
  utcOffsetMinutesAt,
  localHourAt,
} from "./afterHours";
export { getString, getNumber, getNested, getNestedString, getNestedNumber, inferOutcome, outcomeForHook, backgroundTaskId, looksLikeCorrection, mintIdempotencyKey } from "./payload";
export { COLLECTOR_PLATFORM, detectCollectorPlatform } from "./collectorPlatform";
export type { CollectorPlatform, PlatformProbe } from "./collectorPlatform";
export { COLLECTOR_VERSION, UNRELEASED_COLLECTOR_VERSION, describeCollectorVersion } from "./collectorVersion";
export {
  FLUSH_LOCK_FRESH_MS,
  HOOK_DELIVERY_ENV_VAR,
  OUTBOX_FLUSH_COMMAND,
  flushLockPath,
  hookDeliveryInline,
  runOutboxFlush,
  startBackgroundFlush
} from "./backgroundDelivery";
export type { BackgroundFlushOptions } from "./backgroundDelivery";
export {
  RELEASE_CHECK_ENV_VAR,
  RELEASE_MANIFEST_URL,
  compareReleases,
  describeReleaseCheck,
  installedBundleVersion,
  pendingReleaseNotice,
  readReleaseCheck,
  refreshReleaseCheck,
  releaseCheckPath,
  releaseStanding,
  runsFromInstalledBundle
} from "./releaseCheck";
export type { ReleaseCheck, ReleaseStanding } from "./releaseCheck";
export { AscendaEventSender, AscendaSemanticEventError, TOKEN_RENEW_LEAD_MS, buildEventBody, buildEventPayload } from "./eventSender";
export type { EventIdentity, EventSenderConfig, MappedEvent, MappedSemanticEvent, OutboxDrainReport } from "./eventSender";
export { toAgentEvent } from "./agentEvent";
export { EVENT_LOG_ENV_VAR, EVENT_LOG_OFF, appendEventLog, defaultEventLogPath, describeEventLog, expandUserPath, parseEventLogFlag, resolveEventLog, resolveEventLogPath } from "./eventLog";
export type { EventLogEntry, EventLogOptions, EventLogSetting, EventLogSource } from "./eventLog";
export {
  DEFAULT_API_BASE_URL,
  MissingInstallationIdError,
  deliverHookEvents,
  flushHookOutbox,
  loadCliAgentConfig,
  withForgeKeys,
  withPromptId,
  resolveCliAgentInstallationId,
  resolveContextHashes
} from "./hookAdapter";
export type { CliAgentConfig, CliAgentIdentity, HookDeliveryOptions, InstallationIdSource, ResolvedInstallationId } from "./hookAdapter";
export {
  cliAgentHookBinPath,
  cliAgentRefreshAdapter,
  findStaleHookCommands,
  isCliAgentManagementCommand,
  ourHookPositions,
  refreshCliAgentHooks,
  registeredHookSets,
  runCliAgentSetup,
  trustProblemLines,
  writeHookSettings
} from "./cliAgentSetup";
export type { CliAgentSetupSpec, HookPosition, HookSettingsFormat, HookTrustReport, SetupScope } from "./cliAgentSetup";
export { ALWAYS_SENT, FAMILY_SENTENCES, FREE_TEXT_KEYS, REFUSALS, renderSetupDisclosure } from "./setupDisclosure";
export type { DisclosureFamily, SetupDisclosureOptions } from "./setupDisclosure";
export {
  credentialsFilePath,
  isLocalOnlyHostInstall,
  readHostCredentials,
  readMachineCredentials,
  removeHostCredentials,
  writeHostCredentials,
  writeEventLogSetting,
  writeRepoKeysSetting,
  writeHookRefreshSetting,
  writeMachineCredentials,
  writeTopLevelCredentials
} from "./credentials";
export type { HostCredentials, MachineCredentials } from "./credentials";
export { consumeTurnDurationMs, readTurnPromptId, recordTurnStart } from "./turnState";
export { clearSentEffortLevel, readSentEffortLevel, recordSentEffortLevel } from "./effortState";
export {
  EVENT_TOKEN_TTL_MS,
  ascendaHome,
  defaultTokenFilePath,
  listPersistedToolInstallationIds,
  persistEventWriteToken,
  readTokenExpiry,
  readTokenFile,
  tokenExpiryFilePath
} from "./tokenStore";
export {
  defaultStateFilePath,
  readCollectorState,
  recordSendOutcome,
  shouldAnnounceFailure,
  markFailureNotified,
  unresolvedStateFilePath,
  unresolvedToolInstallationId,
  recordOutboxDiscard
} from "./stateStore";
export type { CollectorState, OutcomeDetail, SendOutcome, OutboxDiscardReason, OutboxDiscardRecord } from "./stateStore";
export {
  OUTBOX_DRAIN_ENV_VAR,
  DEFAULT_OUTBOX_MAX_ENTRIES,
  DEFAULT_OUTBOX_MAX_AGE_MS,
  DEFAULT_OUTBOX_DRAIN_BATCH_SIZE,
  outboxDrainEnabled,
  defaultOutboxFilePath,
  appendToOutbox,
  readOutboxSummary,
  claimOutbox,
  enforceOutboxBounds
} from "./outbox";
export type { OutboxEntry, OutboxBounds, OutboxDiscard, OutboxSummary, ClaimedOutbox } from "./outbox";
export { systemTimeProvider, fixedTimeProvider } from "./timeProvider";
export type { TimeProvider } from "./timeProvider";
export { machineSaltFilePath, readOrCreateMachineSalt, hashWithMachineSalt } from "./salt";
export { deriveWorkContext, deriveBranchHash, deriveBranchHashForCwd, normalizeBranchName, readBranchName } from "./workContext";
export type { WorkContext } from "./workContext";
export {
  recordWorkContext,
  recordWorkContextAlias,
  readWorkContextRegistry,
  workContextRegistryFilePath
} from "./contextRegistry";
export type { WorkContextRegistry, WorkContextRegistryEntry } from "./contextRegistry";
export {
  forgeProjectHash,
  forgeRepoKey,
  forgeBranchKey,
  parseForgeFullName,
  readForgeFullName,
  forgeFullNameFromConfig,
  recordForgeProjectAlias
} from "./forgeProject";
export { deriveAccountKey, extraClaudeProfileDirs, readPlanTier, ACCOUNT_KEY_VERSION } from "./accountKey";
export { REPO_KEYS_ENV_VAR, deriveForgeKeysForCwd, repoKeysEnabled } from "./forgeKeys";
export type { ForgeKeys } from "./forgeKeys";
export { runSquadronJoin, leaseEnd, generateCallsign, normaliseBookingReference, callsignProblem, describeGate, describeSquadronRefusal, SQUADRON_AIRCRAFT, SQUADRON_COLOURS } from "./squadronJoin";
export type { SquadronJoinContext } from "./squadronJoin";
export { previewJoinCode, startSquadronJoin } from "./http";
export type { JoinCodePreview, SquadronJoinStatus } from "./http";
export { emitLiveSignal, deliverLine, bucketPromptSize, promptSizeMetadata, liveBusSocketPath, liveBusSocketCandidates, LIVE_BUS_BACKGROUND_TRUST_MS } from "./liveBus";
export { holdForSaver, heldForSaver, probeSocket, readSaverStatuses, saverContainerDir, saverReplayPath, saverStatusDir, saverSupportDir, SAVER_REPLAY_WINDOW_MS } from "./saverHandoff";
export type { SaverStatus, SaverStatusReading, SocketState } from "./saverHandoff";
export { colourEnabled, terminalStyle } from "./terminalStyle";
export type { TerminalStyle, Tone } from "./terminalStyle";
export { describeAge, hookLauncherScript, hookRunnerCommand, hookRunnerPaths, installHookRunner, isDowngrade, lastHookPath, readLastHook, removeHookRunner, resolveHookNode, stampLastHook, tidyHomePath, writeAtomically } from "./hookRunner";
export { replaceSettingsFile } from "./settingsFile";
export type { HookLauncherOptions, HookRunnerPaths, LastHook, NodeResolution } from "./hookRunner";
export { describePluginBundleOutcome, installPluginBundle, pluginBundlePaths } from "./pluginBundle";
export type { PluginBundleOutcome, PluginBundlePaths } from "./pluginBundle";
export { DOCTOR_VALUE_COLUMN, doctorRow, liveSignalDoctorLines } from "./liveSignalDoctor";
export type { HookRegistration, LiveSignalDoctorOptions } from "./liveSignalDoctor";
export type { LiveBusEvent, LiveBusSignal, LiveBusStopFailureKind, PromptSizeBucket } from "./liveBus";
export { HOOK_SET_FLAG, UNVERSIONED_HOOK_SET, describeHookSetChanges, hookSetArgument, hookSetChanges, hookSetOfCommand, isHookSet, readHookSet, readViaPlugin } from "./hookSet";
export type { HookSetChanges } from "./hookSet";
export {
  HOOK_REFRESH_ENV_VAR,
  HOOK_REFRESH_INTERVAL_MS,
  assessHookRegistrations,
  forgetHookRegistration,
  hookRefreshDisabled,
  hookRefreshOffReason,
  hookRefreshStampPath,
  hookRegistrationDoctorLines,
  hookRegistrationsPath,
  readHookRegistrations,
  readLastHookRefresh,
  recordHookRegistration,
  refreshHookRegistrations
} from "./hookRefresh";
export type { HookRefreshAdapter, HookRefreshOutcome, HookRefreshResult, HookRegistrationAssessment, HookRegistrationRecord, HookRegistrationScope } from "./hookRefresh";
export { AGENT_PROCESS, findAgentPid, findAgentProcess, livePidFields, probeProcess, psArgsLookup, psLookup, psStartLookup, scriptMarkerIn } from "./agentProcess";
export type { AgentProcessMatch, AgentProcessRule, FindAgentPidOptions, ProcessArgsLookup, ProcessInfo, ProcessLiveness, ProcessLookup, ProcessStartLookup, ProbeOptions } from "./agentProcess";
export {
  AscendaApiError,
  createPairingSession,
  getPairingStatus,
  getStudyJoinStatus,
  renewToolToken,
  postToolEvent,
  postToolEventsBatch,
  parseIngestResponse,
  isRetryableStatus,
  readInitiatives,
  readReady,
  readStudyNotices,
  markStudyNoticeShown,
  setStudyObjection,
  startStudyJoin
} from "./http";
export type { IngestOutcome, IngestBatchItemResult, InitiativesRead, ReadyInstallationHealth, ReadyPhase, ReadyPoll, ReadyRead, StudyNoticesRead } from "./http";
export { INITIATIVE_COPY, initiativesStatusLines, renderInitiatives } from "./initiatives";
export type { InitiativeCopy, InitiativesStatusContext } from "./initiatives";
export { NOTICED_PURPOSES, renderStudyNotices, runStudyObjection, studyNoticeStatus } from "./studyNotices";
export type { NoticedPurpose, StudyNoticesStatus, StudyNoticesStatusContext, StudyObjectionContext } from "./studyNotices";
export { describeRefusal as describeStudyJoinRefusal, describeStudyKind, describeStudyGrant, formatWindow, gitOfferLine, runStudyJoin } from "./studyJoin";
export { WEEKLY_POSTER_CONNECT_URL, pairingConfirmLines, pairingConfirmUrl, studyJoinConfirmUrl } from "./confirmLinks";
export {
  PAIR_JOIN_OUTCOME_FILE_ENV,
  PAIR_ORG_JOIN_CODE_ENV,
  createPairingAttempt,
  pairingAttemptLines,
  pairingJoinOutcome,
  settleStudyJoin,
  writePairingJoinOutcome
} from "./pairingStudyJoin";
export type { PairingAttempt, PairingJoinOutcome } from "./pairingStudyJoin";
export type { StudyJoinContext, StudyJoinOutcome } from "./studyJoin";
export {
  CALL_CAPTURE_ENV_VAR,
  READ_ONLY_TOOLS,
  captureDir,
  captureEnabled,
  captureStatus,
  setCaptureEnabled,
  pruneCapture,
  runCallCapture,
  hashCapturePath,
  hashCaptureLine,
  hashCaptureRepo,
  normaliseLine,
  isTrivialLine,
  offloadableFolders,
  touchesOffloadable,
  parseUnifiedDiff,
  diffSnapshots,
  pathSaltFilePath,
  dayFilePath
} from "./callCapture";
export type { CaptureRecord, CaptureFileDelta, CaptureInput, CaptureOutcome, CaptureStatus } from "./callCapture";
export { captureReport, classifyHunk, indexRecords, parseHunks, readRecords, isGeneratedPath } from "./callCaptureMatch";
export type { CaptureReport, RepoReport, HunkResult, HunkVerdict, ReportOptions } from "./callCaptureMatch";
