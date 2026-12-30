/**
 * Long-term memory settings panel (browser half).
 *
 * Renders one page in the Settings panel under `settings.section`: a status and
 * core-memory overview with capacity, pressure and review controls, a journal and
 * knowledge-browser with a document preview, a semantic search tab that calls the
 * same hybrid retrieval the agent uses, and the settings tab.
 *
 * Data comes exclusively from the Host routes under `api/long-term-memory/*`, so the
 * panel never reads the filesystem itself.
 */
window.__ModuleLoader__.load({
  id: 'dsh-memtree',
  factory(require) {
    const React = require('react')
    // The panel renders documents with the shared Markdown primitive; degrade to <pre> if the
    // host does not expose it (e.g. an older shell or a unit-test harness).
    const Primitives = (() => {
      try {
        return require('@deepseek-ai/dsh-client-ui-primitives')
      } catch {
        return null
      }
    })()
    const MarkdownText = Primitives?.MarkdownText ?? Primitives?.default?.MarkdownText ?? null
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo, useRef } = React

    // Shown in the page header so a stale browser bundle is obvious at a glance.
    const PANEL_VERSION = '0.21.2'
    const ZH = (navigator.language || 'en').toLowerCase().startsWith('zh')
    const TEXT = {
      zh: {
        navTitle: '长期记忆',
        title: '长期记忆',
        subtitle: 'Memory as File：每个 Agent 模式在全局维护一份记忆，跨工作目录共享、可读可改可带走。',
        versionTitle: 'client bundle',
        refresh: '刷新',
        modeSelectHint: '查看哪个模式的记忆',
        openCore: '打开 MEMORY.md',
        mode: '模式',
        enabled: '已开启',
        disabled: '已关闭',
        loading: '加载中…',
        loadFailed: '加载失败',
        never: '从未',
        empty: '还没有记忆文件。没有定时总结：Agent 判断对话里有值得保留的信息时，会用 memory_write 写在这里。',
        workspaceTitle: '记忆工作区',
        backgroundModel: '后台模型',

        tabOverview: '概览',
        tabJournal: '日志',
        tabKnowledge: '知识库',
        tabSearch: '检索',
        tabSettings: '设置',
        tabCore: '核心记忆',

        coreTitle: '核心长期记忆',
        coreSubtitle: 'MEMORY.md · 每轮注入系统提示的稳定约定与边界',
        coreInjectionOn: '注入已开启',
        coreInjectionOff: '注入未开启',
        coreAdminTitle: '核心记忆条目',
        coreAdminDesc: '运行中的条目排在最前面并高亮；可查看、编辑、退役和恢复核心条目，受保护条目的操作会先请求确认。',
        coreAdminRefresh: '刷新',
        coreAdminEmpty: '没有核心条目。',
        coreEdit: '编辑',
        coreSave: '保存',
        coreCancel: '取消',
        coreRetire: '退役',
        coreRestore: '恢复',
        coreProtected: '受保护',
        coreStatusActive: '运行中',
        coreStatusRetired: '已退役',
        coreStatusArchived: '已归档',
        coreStatusSuperseded: '已取代',
        coreAuditTitle: '最近审计',
        coreAuditEmpty: '暂无审计记录。',
        coreBusy: '处理中…',
        coreUsed: '已用',
        coreLimitLabel: '上限',
        coreRemaining: '剩余',
        coreEntriesUnit: '条',
        coreSectionsUnit: '分区',
        coreLastReview: '上次复审',
        coreReviewButton: '复审核心记忆',
        coreReviewPreviewing: '复审中…',
        coreReviewApplying: '复审并应用中…',
        coreReviewHint: '复审会检查过期、重复和超预算的条目，先给出预演结果；确认后会重新复审并应用，模型判断不同时结果可能与预演不同。',
        coreReviewPreviewNote: '以下是复审预演结果，MEMORY.md 尚未修改。',
        coreReviewAppliedNote: '已重新复审并写入本次结果，容量与条目已刷新。',
        coreReviewDryRunBadge: '预演',
        coreReviewAppliedBadge: '已应用',
        coreReviewResultTitle: '复审结果',
        coreReviewApply: '重新复审并应用',
        coreReviewCandidateCount: '候选',
        coreReviewActionCount: '动作',
        coreReviewSkippedCount: '跳过',
        coreSectionsTitle: '分区占用',
        coreSectionsEmpty: 'MEMORY.md 还没有条目。',
        coreLevelOk: '容量健康',
        coreLevelWarn: '接近上限',
        coreLevelFull: '需要复审',
        coreLevelOff: '未注入',
        corePressureTitle: '有待处理的压力标记',
        corePressureSince: '标记于',
        corePressureOver: '超出',
        corePressureThreshold: '阈值',
        pressureScopeTotal: '全部核心记忆',
        kindPreference: '偏好',
        kindRedLine: '红线',
        kindConvention: '协作约定',
        kindStableFact: '稳定事实',
        actionKeep: '保留',
        actionRefine: '精修',
        actionDemote: '降级',
        actionRetire: '移除',

        statJournal: '日志与笔记',
        statJournalHint: 'memory/ 下的每日索引与主题笔记',
        statKnowledge: '长期知识',
        statKnowledgeHint: 'digest/ 中经整理沉淀的节点',
        statChunks: '索引片段',
        statChunksHint: 'BM25 关键词索引',
        statVectors: '向量检索',
        statVectorsHint: '未启用，仅关键词检索',
        vectorsReady: '已就绪',
        vectorsOff: '未启用',

        captureTitle: '自动记忆',
        captureDescription: 'Agent 判断对话里有值得保留的信息时，当场写成笔记；没有定时任务，也没有额外的汇总模型调用。',
        captureStep1: '判断',
        captureStep2: '写记忆',
        captureStep3: '刷新索引',
        captureFootnote: '记忆写入由 Agent 决定，一次 memory_write 即一次工具调用。',
        consolidationTitle: '记忆整理',
        consolidationDescription: '把变化的日志提炼进长期知识：每条日志只产生一个动作（新建 / 佐证 / 精修 / 纠正 / 跳过）。',
        consolidationStep1: '扫描变化',
        consolidationStep2: '提炼节点',
        consolidationStep3: '推进水位',
        consolidationFootnote: '只处理有变化的日志；没有变化时不调用模型。',
        consolidatePreview: '预演整理',
        consolidateRun: '立即整理',
        consolidating: '整理中…',
        dreamDone: '整理完成',
        dreamPreviewDone: '整理预演完成（未写入）',
        lastDream: '上次整理',

        componentsTitle: '组件',
        componentsDescription: '文件存储、关键词索引、向量检索与 Wikilink 图谱的实际状态。',
        componentFiles: '文件存储',
        componentKeyword: '关键词索引',
        componentVector: '向量检索',
        componentGraph: 'Wikilink 图谱',
        files: '文件',
        index: '索引',
        nodes: '节点',
        edges: '连线',
        fieldModel: '模型',
        healthOk: '就绪',
        healthBad: '需要处理',
        advanced: '高级信息',
        citations: '助手引用',
        root: '记忆根目录',
        cwd: '工作目录',

        journal: '日志',
        knowledge: '知识库',
        journalDescription: '按天记录：原始经过、判断与结论，作为可追溯的证据层。',
        knowledgeDescription: '整理后的长期知识：Wikilink 互连、带 Sources 证据链。',
        fileCount: '个文件',
        searchFiles: '筛选文件',
        filterPlaceholder: '筛选文件…',
        noSearchResults: '没有匹配的文件',
        fileListLimited: '仅显示前 200 个',
        selectFile: '从左侧选择一个文件',
        previewEmpty: '选择左侧文件查看内容。',
        documentMetadata: '文档元数据',
        documentContent: '文档内容',
        relations: '关联知识',
        outbound: '下联',
        inbound: '上联',
        noRelations: '暂无关联',
        knowledgeGraph: '知识图谱',
        knowledgeGraphHint: '来自 Wikilink 的连接网络；拖拽节点调整布局，点击节点查看详情。',
        graphAll: '全部',
        graphCore: '核心',
        graphKnowledge: '知识',
        graphDaily: '日志',
        graphCatCore: '核心',
        graphCatProcedure: '流程',
        graphCatWiki: '百科',
        graphCatPersonal: '个人',
        graphCatDaily: '日志',
        graphCatOther: '其他',
        graphRelations: '条关联',
        graphDragHint: '拖拽节点调整布局 · 空白处拖动平移 · 滚轮缩放 · 点击节点打开',
        graphZoomIn: '放大',
        graphZoomOut: '缩小',
        graphResetView: '重置视图',
        graphEmpty: '记忆之间还没有 Wikilink 连接。',
        graphAriaLabel: '长期知识图谱',
        graphSnapshot: '快照',
        graphView2d: '2D',
        graphView3d: '3D',
        graphViewAria: '图谱视图',
        graphLayoutAria: '图谱布局',
        graphLayoutNatural: '自然布局',
        graphLayoutUniform: '均匀布局',
        graphLayoutCustom: '自定义布局',
        graphNaturalAction: '自然',
        graphUniformAction: '均匀',
        graphQuietAction: '安静',
        graphOrbitShort: '拖动旋转 · 滚轮缩放',
        graphOrbitAria: '三维图谱视角',
        graphSelectNode: '选择节点',
        graphNoNodeSelected: '未选择节点',
        graphSelectNodeText: '点击图谱中的节点查看详情。',
        graphNodeDetail: '节点详情',
        graphOpenFile: '打开笔记',
        graphCopyPath: '复制路径',
        graphCopied: '已复制',
        graphPath: '路径',
        graphCategory: '分类',
        graphLinkCount: '关联数',
        graphLegendScope: '核心范围',
        graphLegendTemporal: '日志引用',
        graphLegendSemantic: '知识关联',
        graphAria3d: '长期知识图谱（三维）',
        graphFooterHint: '拖拽节点调整布局 · 点击节点查看详情 · 双击打开笔记',
        graphZoomInAction: '放大视角',
        graphZoomOutAction: '缩小视角',
        collapseGroup: '收起分组',
        expandGroup: '展开分组',
        openFile: '打开',

        searchPlaceholder: '例如：锂价下跌对宁德时代利润的影响',
        searchButton: '检索',
        searching: '检索中…',
        searchEmpty: '输入问题后检索个人知识库（BM25 + 向量 + 图谱展开）。',
        noResults: '没有找到相关记忆。',
        score: '融合',
        keyword: '关键词',
        vector: '语义',
        searchAriaLabel: '检索长期记忆',

        settings: '设置',
        settingsHint: '这些值保存在插件自己的配置里，覆盖 profile 中的默认值；密钥只保存名字，真实值仍在 Host 凭据库。',
        settingsEmbeddings: '语义搜索（Embedding）',
        settingsEmbeddingsHint: '配置后 memory_search 在 BM25 之外增加向量检索，并用 RRF 融合。留空则仅关键词检索。',
        settingsDream: '记忆整理模型（Auto Dream）',
        settingsDreamHint: '把每日笔记整合进长期知识时使用；留空则用 Agent 当前默认模型。',
        settingsRhythm: '记忆节奏',
        settingsRhythmHint: 'Auto Dream 是否按每日时刻或固定间隔自动整理。对话汇总不再有定时任务，由 Agent 自行判断何时写记忆。',
        fieldDreamEnabled: '启用 Auto Dream',
        fieldAutoRun: '按计划自动整理',
        fieldDailyAt: '每日整理时间（HH:MM）',
        fieldDailyAtHint: '本地时间，24 小时制；留空表示不用每日时刻。',
        fieldInterval: '或固定间隔（分钟）',
        fieldIntervalHint: '0 = 关闭；与每日时间可同时设置，任一命中即执行。',
        fieldSecret: '密钥值（只写，不回显）',
        fieldSecretEmpty: '未设置；输入后保存即可写入凭据库',
        secretConfigured: '已配置：***（不可查看）',
        secretMissing: '未配置',
        fieldEnabled: '启用',
        fieldBaseURL: '接口地址（Base URL）',
        fieldModel: '模型',
        fieldMaxTokens: '最大输出 tokens',
        fieldTimeout: '超时（毫秒）',
        fieldTimeoutHint: '仅自定义端点的单次请求超时；留空按预算放大：30 秒 + 每 token 5 毫秒',
        fieldEmptyMeansAgent: '留空 = 使用 Agent 默认模型',
        fieldDreamModelDefault: '默认模型（跟随 DSH 设置里的默认模型）',
        fieldDreamModelHint: '取自「设置 → 模型」里已配置的 provider；默认项跟随 Agent 默认模型，改默认模型时这里自动跟随。',
        fieldCustomEndpoint: '改用自定义端点（高级）',
        fieldCustomEndpointHint: '只有需要私有 OpenAI 兼容端点时才打开；打开后不再使用 DSH 模型列表。',
        fieldCustomModel: '模型 ID（自定义端点）',
        routeDefault: '默认模型',
        routeHost: 'DSH 模型',
        routeCustom: '自定义端点',
        save: '保存',
        saving: '保存中…',
        saved: '已保存并生效',
        pending: '有未保存的修改',
        savedState: '已与 profile 配置同步',
        reset: '还原',
        close: '关闭',
        modesSection: 'Agent 模式',
        modesSectionHint: '每个模式默认维护一份独立记忆树；这里切换是否对该模式启用长期记忆，也可把某个模式指向另一个模式共用同一棵记忆树。',
        shareMemory: '共享记忆',
        shareOwn: '独立（不共享）',
        shareWith: '共享自',
        noMemory: '尚无记忆',
        hasMemory: '已有记忆',
      },
      en: {
        navTitle: 'Long-Term Memory',
        title: 'Long-Term Memory',
        subtitle: 'Memory as File: each Agent mode keeps one global memory shared across workspaces.',
        versionTitle: 'client bundle',
        refresh: 'Refresh',
        modeSelectHint: 'Which mode to inspect',
        openCore: 'Open MEMORY.md',
        mode: 'Mode',
        enabled: 'Enabled',
        disabled: 'Disabled',
        loading: 'Loading…',
        loadFailed: 'Failed to load',
        never: 'never',
        empty: 'No memory files yet. There is no scheduled summary: the Agent writes here with memory_write when it judges something worth keeping.',
        workspaceTitle: 'Memory workspace',
        backgroundModel: 'background model',

        tabOverview: 'Overview',
        tabJournal: 'Notes',
        tabKnowledge: 'Knowledge',
        tabSearch: 'Search',
        tabSettings: 'Settings',
        tabCore: 'Core',

        coreTitle: 'Core long-term memory',
        coreSubtitle: 'MEMORY.md · stable agreements injected on every turn',
        coreInjectionOn: 'Injection on',
        coreInjectionOff: 'Injection off',
        coreAdminTitle: 'Core entries',
        coreAdminDesc: 'Running entries are listed first and highlighted; inspect, edit, retire, and restore core entries, and protected entries ask for confirmation first.',
        coreAdminRefresh: 'Refresh',
        coreAdminEmpty: 'No core entries yet.',
        coreEdit: 'Edit',
        coreSave: 'Save',
        coreCancel: 'Cancel',
        coreRetire: 'Retire',
        coreRestore: 'Restore',
        coreProtected: 'protected',
        coreStatusActive: 'Running',
        coreStatusRetired: 'Retired',
        coreStatusArchived: 'Archived',
        coreStatusSuperseded: 'Superseded',
        coreAuditTitle: 'Recent audit',
        coreAuditEmpty: 'No audit events yet.',
        coreBusy: 'Working…',
        coreUsed: 'Used',
        coreLimitLabel: 'Limit',
        coreRemaining: 'Remaining',
        coreEntriesUnit: 'entries',
        coreSectionsUnit: 'sections',
        coreLastReview: 'Last review',
        coreReviewButton: 'Review core memory',
        coreReviewPreviewing: 'Reviewing…',
        coreReviewApplying: 'Re-reviewing and applying…',
        coreReviewHint: 'Review checks stale, duplicate and over-budget entries. It previews the result first; applying runs a fresh review and writes its result, so it may differ from the preview.',
        coreReviewPreviewNote: 'This is a preview; MEMORY.md has not been changed.',
        coreReviewAppliedNote: 'A fresh review ran and its result was applied; capacity and entries are refreshed.',
        coreReviewDryRunBadge: 'Preview',
        coreReviewAppliedBadge: 'Applied',
        coreReviewResultTitle: 'Review result',
        coreReviewApply: 'Re-review and apply',
        coreReviewCandidateCount: 'Candidates',
        coreReviewActionCount: 'Actions',
        coreReviewSkippedCount: 'Skipped',
        coreSectionsTitle: 'Section usage',
        coreSectionsEmpty: 'MEMORY.md has no entries yet.',
        coreLevelOk: 'Healthy',
        coreLevelWarn: 'Nearly full',
        coreLevelFull: 'Needs review',
        coreLevelOff: 'Not injected',
        corePressureTitle: 'Pending pressure marker',
        corePressureSince: 'marked at',
        corePressureOver: 'over',
        corePressureThreshold: 'threshold',
        pressureScopeTotal: 'all core memory',
        kindPreference: 'Preferences',
        kindRedLine: 'Red lines',
        kindConvention: 'Conventions',
        kindStableFact: 'Stable facts',
        actionKeep: 'Keep',
        actionRefine: 'Refine',
        actionDemote: 'Demote',
        actionRetire: 'Retire',

        statJournal: 'Notes and journal',
        statJournalHint: 'Daily index pages and topic notes in memory/',
        statKnowledge: 'Long-term knowledge',
        statKnowledgeHint: 'Consolidated nodes in digest/',
        statChunks: 'Indexed chunks',
        statChunksHint: 'BM25 keyword index',
        statVectors: 'Vector search',
        statVectorsHint: 'Off; keyword search only',
        vectorsReady: 'ready',
        vectorsOff: 'off',

        captureTitle: 'Auto memory',
        captureDescription: 'When the agent judges that this conversation produced something worth keeping, it writes the note itself right away. No schedule, no extra summarizer model.',
        captureStep1: 'Judge',
        captureStep2: 'Write note',
        captureStep3: 'Reindex',
        captureFootnote: 'The agent decides what to write; one memory_write call is one tool call.',
        consolidationTitle: 'Consolidation',
        consolidationDescription: 'Distils changed daily notes into long-term knowledge: each note yields one action (create / corroborate / refine / correct / skip).',
        consolidationStep1: 'Scan changes',
        consolidationStep2: 'Distil node',
        consolidationStep3: 'Advance watermark',
        consolidationFootnote: 'Only changed notes are processed; no change means no model call.',
        consolidatePreview: 'Preview',
        consolidateRun: 'Consolidate now',
        consolidating: 'Consolidating…',
        dreamDone: 'Consolidation finished',
        dreamPreviewDone: 'Consolidation preview finished (nothing written)',
        lastDream: 'Last dream',

        componentsTitle: 'Components',
        componentsDescription: 'Live state of file storage, keyword index, vector search and the wikilink graph.',
        componentFiles: 'File store',
        componentKeyword: 'Keyword index',
        componentVector: 'Vector search',
        componentGraph: 'Wikilink graph',
        files: 'Files',
        index: 'Index',
        nodes: 'Nodes',
        edges: 'Edges',
        fieldModel: 'Model',
        healthOk: 'Ready',
        healthBad: 'Needs attention',
        advanced: 'Advanced',
        citations: 'Assistant citations',
        root: 'Memory root',
        cwd: 'Working directory',

        journal: 'Notes',
        knowledge: 'Knowledge',
        journalDescription: 'Day-by-day record: what happened, what was decided, kept as the evidence layer.',
        knowledgeDescription: 'Consolidated knowledge: wikilinked nodes with a Sources trail.',
        fileCount: 'files',
        searchFiles: 'Filter files',
        filterPlaceholder: 'Filter files…',
        noSearchResults: 'No matching files',
        fileListLimited: 'Showing the first 200',
        selectFile: 'Pick a file on the left',
        previewEmpty: 'Select a file to preview it.',
        documentMetadata: 'Document metadata',
        documentContent: 'Document',
        relations: 'Linked knowledge',
        outbound: 'Outbound',
        inbound: 'Inbound',
        noRelations: 'No links yet',
        knowledgeGraph: 'Knowledge graph',
        knowledgeGraphHint: 'Wikilink connections; drag nodes to rearrange and click one for details.',
        graphAll: 'All',
        graphCore: 'Core',
        graphKnowledge: 'Knowledge',
        graphDaily: 'Journal',
        graphCatCore: 'Core',
        graphCatProcedure: 'Procedure',
        graphCatWiki: 'Wiki',
        graphCatPersonal: 'Personal',
        graphCatDaily: 'Journal',
        graphCatOther: 'Other',
        graphRelations: 'links',
        graphDragHint: 'Drag a node to rearrange · drag empty space to pan · scroll to zoom · click to open',
        graphZoomIn: 'Zoom in',
        graphZoomOut: 'Zoom out',
        graphResetView: 'Reset view',
        graphEmpty: 'No wikilinks between memories yet.',
        graphAriaLabel: 'Long-term knowledge graph',
        graphSnapshot: 'Snapshot',
        graphView2d: '2D',
        graphView3d: '3D',
        graphViewAria: 'Graph view',
        graphLayoutAria: 'Graph layout',
        graphLayoutNatural: 'Natural layout',
        graphLayoutUniform: 'Uniform layout',
        graphLayoutCustom: 'Custom layout',
        graphNaturalAction: 'Natural',
        graphUniformAction: 'Uniform',
        graphQuietAction: 'Quiet',
        graphOrbitShort: 'Drag to orbit · scroll to zoom',
        graphOrbitAria: '3D graph camera',
        graphSelectNode: 'Select node',
        graphNoNodeSelected: 'No node selected',
        graphSelectNodeText: 'Click a node in the graph to see its details.',
        graphNodeDetail: 'Node details',
        graphOpenFile: 'Open note',
        graphCopyPath: 'Copy path',
        graphCopied: 'Copied',
        graphPath: 'Path',
        graphCategory: 'Category',
        graphLinkCount: 'Links',
        graphLegendScope: 'Core scope',
        graphLegendTemporal: 'Journal reference',
        graphLegendSemantic: 'Knowledge link',
        graphAria3d: 'Long-term knowledge graph (3D)',
        graphFooterHint: 'Drag nodes to rearrange · click for details · double-click to open',
        graphZoomInAction: 'Zoom in view',
        graphZoomOutAction: 'Zoom out view',
        collapseGroup: 'Collapse group',
        expandGroup: 'Expand group',
        openFile: 'Open',

        searchPlaceholder: 'e.g. how does a lithium price drop affect CATL margins?',
        searchButton: 'Search',
        searching: 'Searching…',
        searchEmpty: 'Ask a question to search the personal knowledge base (BM25 + vectors + link expansion).',
        noResults: 'No matching memories.',
        score: 'fused',
        keyword: 'keyword',
        vector: 'vector',
        searchAriaLabel: 'Search long-term memory',

        settings: 'Settings',
        settingsHint: 'These values override the profile defaults and live in the plugin store. Secrets are never stored — only the credential name.',
        settingsEmbeddings: 'Semantic search (embeddings)',
        settingsEmbeddingsHint: 'Adds a vector branch to memory_search, fused with BM25 by RRF. Leave empty for keyword-only search.',
        settingsDream: 'Auto Dream model',
        settingsDreamHint: 'Used when daily notes are consolidated into long-term knowledge. Empty uses the Agent default model.',
        settingsRhythm: 'Cadence',
        settingsRhythmHint: 'Whether Auto Dream runs on a daily clock or a fixed interval. Conversation summaries have no schedule any more — the Agent decides when to write memory.',
        fieldDreamEnabled: 'Enable Auto Dream',
        fieldAutoRun: 'Run on schedule',
        fieldDailyAt: 'Daily time (HH:MM)',
        fieldDailyAtHint: 'Local 24-hour clock; empty disables the daily trigger.',
        fieldInterval: 'Or fixed interval (minutes)',
        fieldIntervalHint: '0 = off. Both can be set; either trigger runs the dream.',
        fieldSecret: 'Secret value (write-only)',
        fieldSecretEmpty: 'Not set; type a value and save to store it',
        secretConfigured: 'Configured: *** (not viewable)',
        secretMissing: 'Not configured',
        fieldEnabled: 'Enabled',
        fieldBaseURL: 'Base URL',
        fieldModel: 'Model',
        fieldMaxTokens: 'Max output tokens',
        fieldTimeout: 'Timeout (ms)',
        fieldTimeoutHint: 'Per-request timeout for custom endpoints only; empty = scaled from the budget: 30 s + 5 ms per token',
        fieldEmptyMeansAgent: 'Empty = Agent default model',
        fieldDreamModelDefault: 'Default model (follows DSH Settings → Models)',
        fieldDreamModelHint: 'Taken from the providers configured in Settings → Models; the default entry follows the Agent default model, so changing that default follows here too.',
        fieldCustomEndpoint: 'Use a custom endpoint (advanced)',
        fieldCustomEndpointHint: 'Only when a private OpenAI-compatible endpoint is required; while on, the DSH model list is not used.',
        fieldCustomModel: 'Model id (custom endpoint)',
        routeDefault: 'default model',
        routeHost: 'DSH model',
        routeCustom: 'custom endpoint',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved and applied',
        pending: 'Unsaved changes',
        savedState: 'Synced with the profile config',
        reset: 'Reset',
        close: 'Close',
        modesSection: 'Agent modes',
        modesSectionHint: 'Each mode keeps its own global memory tree by default; toggle whether long-term memory is enabled for it, or point one mode at another to share a single tree.',
        shareMemory: 'Share memory',
        shareOwn: 'Independent (not shared)',
        shareWith: 'Share with',
        noMemory: 'no memory yet',
        hasMemory: 'has memory',
      },
    }[ZH ? 'zh' : 'en']

    const GROUP_ORDER = ['core', 'daily-index', 'daily-note', 'digest', 'other']
    const GROUP_COLOR = {
      core: '#21a366',
      'daily-index': 'var(--dsw-alias-state-warn-primary)',
      'daily-note': 'var(--dsw-alias-state-success-primary)',
      digest: '#5b5bd6',
      other: 'var(--dsw-alias-state-idle-primary)',
    }
    const KIND_LABELS = {
      preference: TEXT.kindPreference,
      red_line: TEXT.kindRedLine,
      convention: TEXT.kindConvention,
      stable_fact: TEXT.kindStableFact,
    }
    const ACTION_LABELS = {
      KEEP: TEXT.actionKeep,
      REFINE: TEXT.actionRefine,
      DEMOTE: TEXT.actionDemote,
      RETIRE: TEXT.actionRetire,
    }

    /* Memory-ledger theme: quiet host surfaces, one green accent for core memory,
       hairline rules and a ticked capacity meter as the single focal element. */
    const LTM_STYLE_ID = 'ltm-memtree-theme'
    const LTM_CSS = [
      '.ltm-page{--ltm-line:var(--dsw-alias-border-l2);--ltm-surface:var(--dsw-alias-bg-layer-3);--ltm-sunken:var(--dsw-alias-bg-layer-2);--ltm-ink:var(--dsw-alias-label-primary);--ltm-ink-2:var(--dsw-alias-label-secondary);--ltm-ink-3:var(--dsw-alias-label-tertiary);--ltm-accent:color-mix(in srgb,#21a366 72%,var(--dsw-alias-label-primary));--ltm-accent-soft:color-mix(in srgb,#21a366 12%,transparent);--ltm-warn:color-mix(in srgb,#c07a12 76%,var(--dsw-alias-label-primary));--ltm-warn-soft:color-mix(in srgb,#c07a12 13%,transparent);--ltm-danger:var(--dsw-alias-state-error-primary,#c62828);--ltm-knowledge:color-mix(in srgb,#5b5bd6 72%,var(--dsw-alias-label-primary));width:100%;color:var(--ltm-ink);font-size:13px;line-height:1.55}',
      '.ltm-page *{box-sizing:border-box}',
      '.ltm-page :is(button,select,input,summary,[tabindex]):focus-visible{outline:2px solid var(--ltm-accent);outline-offset:2px}',
      '.ltm-page button{font:inherit}',
      '.ltm-page h2,.ltm-page h3,.ltm-page h4{margin:0;letter-spacing:-.01em}',
      '.ltm-page p{margin:0}',
      '.ltm-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}',
      '.ltm-muted{color:var(--ltm-ink-3);font-size:12px}',

      '.ltm-page-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:14px}',
      '.ltm-page-header>div:first-child{min-width:0}',
      '.ltm-page-header h2{font-size:22px;font-weight:660;line-height:1.3}',
      '.ltm-page-header p{max-width:620px;margin-top:5px;color:var(--ltm-ink-3);font-size:13px;line-height:1.55}',
      '.ltm-version{display:inline-block;margin-left:8px;border:1px solid var(--ltm-line);border-radius:999px;padding:0 7px;color:var(--ltm-ink-3);font-size:10px;font-weight:500;line-height:16px;vertical-align:middle;font-variant-numeric:tabular-nums}',
      '.ltm-header-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;padding-top:2px}',

      '.ltm-button{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:32px;border:1px solid var(--ltm-line);border-radius:8px;background:var(--ltm-surface);padding:5px 12px;color:var(--ltm-ink-2);font-size:12px;line-height:1.5;text-decoration:none;white-space:nowrap;cursor:pointer;transition:border-color .12s ease,color .12s ease,background-color .12s ease}',
      '.ltm-button:hover:not(:disabled){border-color:var(--dsw-alias-label-dimmed);color:var(--ltm-ink)}',
      '.ltm-button.primary{border-color:color-mix(in srgb,#168653 80%,var(--ltm-line));background:#1f8a5b;color:#fff}',
      '.ltm-button.primary:hover:not(:disabled){background:#197750;color:#fff}',
      '.ltm-button:disabled{opacity:.45;cursor:default}',
      '.ltm-button.small{min-height:28px;padding:3px 10px;font-size:11px}',

      '.ltm-select,.ltm-input{box-sizing:border-box;min-height:34px;border:1px solid var(--ltm-line);border-radius:8px;background:var(--ltm-surface);padding:6px 12px;color:var(--ltm-ink);font:inherit;font-size:13px;line-height:1.5}',
      '.ltm-input{width:100%}',
      '.ltm-input:focus-visible{border-color:var(--ltm-accent);outline:none}',
      '.ltm-input::placeholder{color:var(--ltm-ink-3)}',
      '.ltm-select{appearance:none;min-height:32px;padding:5px 28px 5px 10px;font-size:12px;cursor:pointer;background-image:linear-gradient(45deg,transparent 50%,var(--ltm-ink-2) 50%),linear-gradient(135deg,var(--ltm-ink-2) 50%,transparent 50%);background-position:calc(100% - 13px) 50%,calc(100% - 9px) 50%;background-size:4px 4px,4px 4px;background-repeat:no-repeat}',
      '.ltm-select:focus-visible{border-color:var(--ltm-accent);outline:none}',

      '.ltm-tabs{display:flex;gap:2px;overflow-x:auto;border-bottom:1px solid var(--ltm-line);scrollbar-width:none}',
      '.ltm-tabs::-webkit-scrollbar{display:none}',
      '.ltm-tab{position:relative;appearance:none;flex:none;border:0;background:none;padding:10px 13px;color:var(--ltm-ink-3);font-size:13px;line-height:1.5;cursor:pointer}',
      '.ltm-tab:hover{color:var(--ltm-ink)}',
      '.ltm-tab.active{color:var(--ltm-ink);font-weight:600}',
      '.ltm-tab.active:after{content:"";position:absolute;right:9px;bottom:-1px;left:9px;height:2px;border-radius:2px;background:var(--ltm-accent)}',
      '.ltm-tab-panel{padding:18px 0 8px;outline:none}',
      '.ltm-stack{display:flex;flex-direction:column;gap:14px}',

      '.ltm-badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--ltm-line);border-radius:999px;padding:2px 9px;color:var(--ltm-ink-2);font-size:11px;line-height:16px;white-space:nowrap}',
      '.ltm-badge i{width:7px;height:7px;flex:none;border-radius:50%;background:var(--ltm-ink-3)}',
      '.ltm-badge.ok{border-color:color-mix(in srgb,#21a366 28%,var(--ltm-line));color:var(--ltm-accent)}',
      '.ltm-badge.ok i{background:var(--ltm-accent);box-shadow:0 0 0 3px var(--ltm-accent-soft)}',
      '.ltm-badge.warn{border-color:color-mix(in srgb,#c07a12 30%,var(--ltm-line));color:var(--ltm-warn)}',
      '.ltm-badge.warn i{background:var(--ltm-warn)}',
      '.ltm-badge.bad{border-color:color-mix(in srgb,var(--ltm-danger) 28%,var(--ltm-line));color:var(--ltm-danger)}',
      '.ltm-badge.bad i{background:var(--ltm-danger)}',
      '.ltm-badge.brand{border-color:color-mix(in srgb,#5b5bd6 30%,var(--ltm-line));color:var(--ltm-knowledge)}',
      '.ltm-badge.brand i{background:var(--ltm-knowledge)}',

      '.ltm-notice{display:flex;flex-direction:column;gap:4px;border:1px solid var(--ltm-line);border-radius:9px;padding:9px 12px;font-size:12px;line-height:1.55;white-space:pre-wrap}',
      '.ltm-notice.error{border-color:color-mix(in srgb,var(--ltm-danger) 30%,var(--ltm-line));background:color-mix(in srgb,var(--ltm-danger) 7%,transparent);color:var(--ltm-danger)}',
      '.ltm-notice.success{border-color:color-mix(in srgb,#21a366 28%,var(--ltm-line));background:var(--ltm-accent-soft);color:var(--ltm-accent)}',
      '.ltm-empty{display:flex;min-height:140px;align-items:center;justify-content:center;padding:18px;color:var(--ltm-ink-3);font-size:13px;text-align:center}',

      '.ltm-tree-line{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.ltm-root-path{min-width:0;flex:1 1 240px;overflow:hidden;color:var(--ltm-ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.5;text-overflow:ellipsis;white-space:nowrap}',

      '.ltm-core{position:relative;border:1px solid var(--ltm-line);border-radius:14px;background:var(--ltm-surface);padding:20px 22px}',
      '.ltm-core:before{position:absolute;top:16px;bottom:16px;left:0;width:3px;border-radius:0 3px 3px 0;background:var(--ltm-accent);content:""}',
      '.ltm-core.level-warn:before{background:var(--ltm-warn)}',
      '.ltm-core.level-full:before{background:var(--ltm-danger)}',
      '.ltm-core.level-off:before{background:var(--ltm-ink-3)}',
      '.ltm-core-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px}',
      '.ltm-core-head>div:first-child{min-width:0}',
      '.ltm-core-title{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}',
      '.ltm-core-title h3{font-size:17px;font-weight:650;line-height:1.35}',
      '.ltm-core-title code{color:var(--ltm-ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}',
      '.ltm-core-desc{margin-top:3px;color:var(--ltm-ink-3);font-size:12px;line-height:1.5}',
      '.ltm-core-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.ltm-core-meter{margin-top:16px}',
      '.ltm-meter-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}',
      '.ltm-meter-value{font-size:26px;font-weight:660;line-height:1.15;letter-spacing:-.02em;font-variant-numeric:tabular-nums}',
      '.ltm-meter-value span{color:var(--ltm-ink-3);font-size:13px;font-weight:500;letter-spacing:0}',
      '.ltm-meter-pct{color:var(--ltm-ink-3);font-size:12px;font-variant-numeric:tabular-nums}',
      '.ltm-meter{position:relative;height:10px;margin-top:9px;overflow:hidden;border-radius:5px;background:var(--ltm-sunken);box-shadow:inset 0 0 0 1px var(--ltm-line)}',
      '.ltm-meter-fill{display:block;height:100%;border-radius:5px;background:var(--ltm-accent);transition:width .3s ease}',
      '.ltm-core.level-warn .ltm-meter-fill{background:var(--ltm-warn)}',
      '.ltm-core.level-full .ltm-meter-fill{background:var(--ltm-danger)}',
      '.ltm-meter-ticks{position:absolute;inset:0;border-radius:5px;background:repeating-linear-gradient(90deg,transparent 0 calc(25% - 1px),color-mix(in srgb,var(--ltm-ink-3) 32%,transparent) calc(25% - 1px) 25%);pointer-events:none}',
      '.ltm-core-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0 0}',
      '.ltm-core-facts div{min-width:0}',
      '.ltm-core-facts dt{color:var(--ltm-ink-3);font-size:10.5px;line-height:1.4}',
      '.ltm-core-facts dd{margin:2px 0 0;overflow:hidden;font-size:12.5px;font-weight:550;line-height:1.45;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.ltm-pressure{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-top:14px;border:1px solid color-mix(in srgb,#c07a12 30%,var(--ltm-line));border-radius:9px;background:var(--ltm-warn-soft);padding:8px 11px;color:var(--ltm-warn);font-size:12px;line-height:1.5}',
      '.ltm-pressure strong{font-weight:650}',
      '.ltm-core-sections{margin-top:16px;border-top:1px solid var(--ltm-line);padding-top:14px}',
      '.ltm-core-sections h4{color:var(--ltm-ink-3);font-size:11px;font-weight:600;line-height:1.5}',
      '.ltm-section-list{display:flex;flex-direction:column;gap:2px;margin:8px 0 0;padding:0;list-style:none}',
      '.ltm-section-item{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;padding:6px 0;border-top:1px solid color-mix(in srgb,var(--ltm-line) 60%,transparent)}',
      '.ltm-section-item:first-child{border-top:0}',
      '.ltm-section-main{display:flex;min-width:0;align-items:baseline;gap:7px}',
      '.ltm-section-main strong{overflow:hidden;font-size:12.5px;font-weight:550;line-height:1.4;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-section-kind{overflow:hidden;color:var(--ltm-ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-section-nums{display:flex;align-items:baseline;gap:10px;color:var(--ltm-ink-2);font-size:11.5px;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.ltm-section-nums .ltm-mono{color:var(--ltm-ink-3)}',

      '.ltm-review-result{margin-top:14px;border:1px solid var(--ltm-line);border-radius:10px;background:var(--ltm-sunken);padding:12px 14px}',
      '.ltm-review-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}',
      '.ltm-review-head h4{font-size:12.5px;font-weight:650;line-height:1.4}',
      '.ltm-review-note{margin-top:4px;color:var(--ltm-ink-3);font-size:11.5px;line-height:1.5}',
      '.ltm-review-summary{margin:8px 0 0;overflow:auto;color:var(--ltm-ink-2);font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word}',
      '.ltm-review-counts{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:9px;color:var(--ltm-ink-3);font-size:11.5px;font-variant-numeric:tabular-nums}',
      '.ltm-review-list{display:flex;flex-direction:column;gap:5px;margin:9px 0 0;padding:0;list-style:none}',
      '.ltm-review-list li{display:flex;flex-wrap:wrap;align-items:baseline;gap:7px;font-size:11.5px;line-height:1.5;overflow-wrap:anywhere}',
      '.ltm-chip{flex:none;border-radius:999px;background:var(--ltm-accent-soft);padding:0 7px;color:var(--ltm-accent);font-size:10.5px;font-weight:600;line-height:17px}',
      '.ltm-chip.muted{background:color-mix(in srgb,var(--ltm-ink-3) 12%,transparent);color:var(--ltm-ink-3)}',
      '.ltm-review-apply{display:flex;justify-content:flex-end;margin-top:10px}',

      '.ltm-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:0;overflow:hidden;border:1px solid var(--ltm-line);border-radius:12px;background:var(--ltm-surface)}',
      '.ltm-stat{min-width:0;padding:13px 15px}',
      '.ltm-stat+.ltm-stat{border-left:1px solid var(--ltm-line)}',
      '.ltm-stat dt{color:var(--ltm-ink-3);font-size:11px;line-height:1.4}',
      '.ltm-stat dd{margin:3px 0 0;font-size:20px;font-weight:640;line-height:1.2;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}',
      '.ltm-stat dd small{display:block;margin-top:3px;overflow:hidden;color:var(--ltm-ink-3);font-size:10.5px;font-weight:400;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}',

      '.ltm-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:stretch}',
      '.ltm-card{display:flex;min-width:0;flex-direction:column;border:1px solid var(--ltm-line);border-radius:12px;background:var(--ltm-surface);padding:15px 17px}',
      '.ltm-card-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:8px}',
      '.ltm-card-title{margin-top:2px;font-size:14.5px;font-weight:640;line-height:1.4}',
      '.ltm-card-desc{margin-top:5px;color:var(--ltm-ink-3);font-size:12px;line-height:1.55}',
      '.ltm-flow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-top:13px}',
      '.ltm-flow-step{position:relative;display:flex;min-width:0;align-items:center;gap:8px;border-radius:8px;background:var(--ltm-sunken);padding:9px 10px}',
      '.ltm-flow-step:not(:last-child):after{position:absolute;right:-14px;width:10px;border-top:1px solid var(--ltm-ink-3);content:""}',
      '.ltm-flow-step span{display:grid;width:22px;height:22px;flex:none;place-items:center;border-radius:6px;background:var(--ltm-surface);color:var(--ltm-ink-3);font-size:9.5px;font-weight:650;font-variant-numeric:tabular-nums}',
      '.ltm-flow-step strong{min-width:0;font-size:11px;font-weight:550;line-height:1.35;overflow-wrap:anywhere}',
      '.ltm-card-foot{margin-top:10px;color:var(--ltm-ink-3);font-size:11px;line-height:1.5}',
      '.ltm-card-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:auto;padding-top:13px}',

      '.ltm-section-heading{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px}',
      '.ltm-section-heading h3{font-size:14px;font-weight:640;line-height:1.5}',
      '.ltm-section-heading p{margin-top:3px;color:var(--ltm-ink-3);font-size:12px;line-height:1.5}',
      '.ltm-components{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
      '.ltm-component{display:flex;min-width:0;flex-direction:column;border:1px solid var(--ltm-line);border-radius:11px;background:var(--ltm-surface);padding:13px 15px}',
      '.ltm-component header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}',
      '.ltm-component header>div{display:flex;min-width:0;flex-direction:column;gap:2px}',
      '.ltm-component header strong{font-size:12.5px;font-weight:600;line-height:1.5}',
      '.ltm-component header small{color:var(--ltm-ink-3);font-size:10.5px;line-height:1.5;overflow-wrap:anywhere}',
      '.ltm-component dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px;margin:11px 0 0;border-top:1px solid var(--ltm-line);padding-top:10px}',
      '.ltm-component dt{color:var(--ltm-ink-3);font-size:10.5px;line-height:1.4}',
      '.ltm-component dd{margin:2px 0 0;color:var(--ltm-ink);font-size:12px;font-weight:500;line-height:1.4;overflow-wrap:anywhere}',

      '.ltm-details{border-top:1px solid var(--ltm-line);padding:11px 0}',
      '.ltm-details summary{cursor:pointer;color:var(--ltm-ink-2);font-size:12.5px;font-weight:600;line-height:1.5}',
      '.ltm-details-body{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px;padding-top:11px}',
      '.ltm-details-body dt{color:var(--ltm-ink-3);font-size:10.5px;line-height:1.4}',
      '.ltm-details-body dd{margin:2px 0 0;overflow:hidden;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.5;text-overflow:ellipsis;white-space:nowrap}',

      '.ltm-library-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}',
      '.ltm-library-head>div{min-width:0}',
      '.ltm-library-head h3{font-size:16px;font-weight:650;line-height:1.4}',
      '.ltm-library-head p{margin-top:3px;color:var(--ltm-ink-3);font-size:12px;line-height:1.5}',
      `.ltm-mg-layout{display:grid;min-height:520px;grid-template-columns:minmax(0,1fr) minmax(240px,280px);gap:12px}
.ltm-mg-panel,.ltm-mg-inspector{border:1px solid var(--ltm-line);border-radius:12px;background:var(--ltm-surface)}
.ltm-mg-panel{position:relative;min-width:0;overflow:hidden}
.ltm-mg-toolbar,.ltm-mg-footer{display:flex;min-height:44px;align-items:center;justify-content:space-between;gap:16px;padding:0 14px;color:var(--ltm-ink-3);font-size:12px;line-height:18px}
.ltm-mg-toolbar{border-bottom:1px solid var(--ltm-line)}
.ltm-mg-toolbar>div:first-child{display:flex;align-items:center;gap:8px}
.ltm-mg-toolbar-right{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 12px}
.ltm-mg-live{width:6px;height:6px;flex:none;border-radius:50%;background:var(--ltm-accent)}
.ltm-mg-toolbar small{color:var(--ltm-ink-3);font-variant-numeric:tabular-nums}
.ltm-mg-mode-toggle{--seg-index:0;position:relative;display:inline-grid;grid-template-columns:repeat(2,1fr);align-items:center;gap:2px;padding:3px;border-radius:7px;background:var(--ltm-sunken)}
.ltm-mg-mode-toggle[data-view="3d"]{--seg-index:1}
.ltm-mg-mode-toggle:before{content:"";position:absolute;top:3px;left:3px;width:calc((100% - 8px)/2);height:calc(100% - 6px);box-sizing:border-box;border:1px solid var(--ltm-line);border-radius:5px;background:var(--ltm-surface);box-shadow:0 1px 2px rgba(0,0,0,.06);transform:translateX(calc(var(--seg-index)*(100% + 2px)));transition:transform 160ms cubic-bezier(.22,1,.36,1);pointer-events:none}
.ltm-mg-mode-toggle button{position:relative;z-index:1;display:inline-flex;min-width:34px;height:24px;align-items:center;justify-content:center;border:0;border-radius:5px;padding:0 9px;color:var(--ltm-ink-3);background:transparent;font-size:11px;font-weight:500;line-height:1;cursor:pointer;transition:color .14s}
.ltm-mg-mode-toggle button:hover,.ltm-mg-mode-toggle button[data-active]{color:var(--ltm-ink)}
.ltm-mg-mode-toggle button:focus-visible{outline:none;box-shadow:0 0 0 2px var(--ltm-accent)}
.ltm-mg-legend{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px 12px}
.ltm-mg-legend span{display:inline-flex;align-items:center;gap:6px}
.ltm-mg-legend span:before{width:14px;height:2px;border-radius:2px;content:"";background:var(--edge-color)}
.ltm-mg-legend [data-edge="scope"]{--edge-color:var(--ltm-ink-3)}
.ltm-mg-legend [data-edge="scope"]:before{background:repeating-linear-gradient(90deg,var(--ltm-ink-3) 0 4px,transparent 4px 7px)}
.ltm-mg-legend [data-edge="temporal"]{--edge-color:color-mix(in srgb,var(--ltm-ink-2) 60%,#87909f)}
.ltm-mg-legend [data-edge="semantic"]{--edge-color:color-mix(in srgb,var(--ltm-accent) 78%,#4d7cfe)}
.ltm-mg-viewport{position:relative;min-height:clamp(390px,42vw,560px);overflow:hidden}
.ltm-mg-controls{position:absolute;z-index:2;top:10px;right:10px;display:inline-flex;align-items:center;gap:2px;padding:4px;border:1px solid var(--ltm-line);border-radius:10px;background:var(--ltm-surface);box-shadow:0 2px 8px rgba(0,0,0,.08);backdrop-filter:blur(8px)}
.ltm-mg-controls>span{display:inline-flex;height:26px;align-items:center;gap:6px;padding:0 8px;border-right:1px solid var(--ltm-line);margin-right:2px;color:var(--ltm-ink-3);font-size:12px;line-height:1;white-space:nowrap}
.ltm-mg-controls>span i{width:6px;height:6px;border-radius:50%;background:var(--ltm-accent)}
.ltm-mg-controls button{display:inline-flex;min-width:28px;height:26px;align-items:center;justify-content:center;border:0;border-radius:6px;padding:0 9px;color:var(--ltm-ink-2);background:transparent;font-size:12px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color .12s,color .12s}
.ltm-mg-controls button:hover{color:var(--ltm-ink);background:var(--ltm-sunken)}
.ltm-mg-controls button[data-active]{color:var(--ltm-ink);background:var(--ltm-sunken)}
.ltm-mg-controls button:focus-visible{outline:none;box-shadow:0 0 0 2px var(--ltm-accent)}
.ltm-mg-svg,.ltm-mg-canvas{display:block;width:100%;height:clamp(390px,42vw,560px);user-select:none}
.ltm-mg-svg{touch-action:pan-y pinch-zoom}
.ltm-mg-canvas{touch-action:none;cursor:grab;outline:none}
.ltm-mg-canvas:focus-visible{outline:2px solid var(--ltm-accent);outline-offset:-2px}
.ltm-mg-canvas[data-hover]{cursor:pointer}
.ltm-mg-canvas[data-dragging]{cursor:grabbing}
.ltm-mg-picker{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;padding:8px 14px;border-top:1px solid var(--ltm-line);background:color-mix(in srgb,var(--ltm-sunken) 55%,transparent);color:var(--ltm-ink-3);font-size:12px;line-height:18px}
.ltm-mg-picker>span{flex:0 0 auto;font-weight:500;white-space:nowrap}
.ltm-mg-picker select{appearance:none;flex:1 1 auto;min-width:0;max-width:340px;height:30px;padding:0 28px 0 10px;border:1px solid var(--ltm-line);border-radius:7px;color:var(--ltm-ink);background-color:var(--ltm-surface);font:inherit;font-size:12px;cursor:pointer}
.ltm-mg-picker select:focus-visible{outline:none;border-color:var(--ltm-accent);box-shadow:0 0 0 2px var(--ltm-accent-soft)}
.ltm-mg-backdrop{fill:var(--ltm-surface)}
.ltm-mg-grid-line{stroke:var(--ltm-line);stroke-width:.6;opacity:.65}
.ltm-mg-edge{fill:none;stroke:color-mix(in srgb,var(--ltm-ink-2) 72%,#87909f);stroke-width:1.05;opacity:.44;vector-effect:non-scaling-stroke;transition:opacity .15s}
.ltm-mg-edge[data-edge="scope"]{stroke:color-mix(in srgb,var(--ltm-ink-2) 78%,#708199);stroke-dasharray:4 5;opacity:.4}
.ltm-mg-edge[data-edge="semantic"]{stroke:color-mix(in srgb,var(--ltm-accent) 82%,#4d7cfe);opacity:.62}
.ltm-mg-node{outline:none;cursor:grab;touch-action:none}
.ltm-mg-node[data-dragging]{cursor:grabbing}
.ltm-mg-halo{fill:color-mix(in srgb,var(--node) 20%,var(--ltm-surface));stroke:color-mix(in srgb,var(--node) 68%,var(--ltm-surface));stroke-width:1.5;transition:r .16s}
.ltm-mg-core{fill:var(--node)}
.ltm-mg-label{fill:color-mix(in srgb,var(--ltm-ink) 78%,var(--ltm-ink-2));font:11px ui-sans-serif,system-ui,-apple-system,sans-serif;pointer-events:auto}
.ltm-mg-svg[data-density="sparse"] .ltm-mg-label{font-size:12px}
.ltm-mg-node:hover .ltm-mg-halo,.ltm-mg-node:focus .ltm-mg-halo,.ltm-mg-node[data-selected] .ltm-mg-halo{fill:color-mix(in srgb,var(--node) 30%,var(--ltm-surface));stroke:var(--node)}
.ltm-mg-node[data-selected] .ltm-mg-label{fill:var(--ltm-ink);font-weight:600}
.ltm-mg-panel[data-quiet] .ltm-mg-legend{display:none}
.ltm-mg-svg[data-quiet] .ltm-mg-node{--node:var(--ltm-ink-3)}
.ltm-mg-svg[data-quiet] .ltm-mg-node[data-selected]{--node:var(--ltm-accent)}
.ltm-mg-svg[data-quiet] .ltm-mg-node[data-dimmed]{opacity:.4}
.ltm-mg-svg[data-quiet] .ltm-mg-node:hover,.ltm-mg-svg[data-quiet] .ltm-mg-node:focus{opacity:1}
.ltm-mg-svg[data-quiet] .ltm-mg-halo{filter:none}
.ltm-mg-svg[data-quiet] .ltm-mg-edge{stroke:var(--ltm-ink-3);stroke-width:.85;stroke-dasharray:none;opacity:.46;pointer-events:none}
.ltm-mg-svg[data-quiet] .ltm-mg-edge[data-dimmed]{opacity:.2}
.ltm-mg-svg[data-quiet] .ltm-mg-label{visibility:hidden;pointer-events:none}
.ltm-mg-svg[data-quiet] .ltm-mg-node:hover text,.ltm-mg-svg[data-quiet] .ltm-mg-node:focus text,.ltm-mg-svg[data-quiet] .ltm-mg-node[data-selected] text{visibility:visible}
.ltm-mg-inspector{min-width:0;min-height:calc(clamp(390px,42vw,560px) + 88px);overflow:hidden;padding:16px 18px}
.ltm-mg-inspector-empty{display:flex;height:100%;min-height:180px;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.ltm-mg-inspector-empty>span{display:grid;width:44px;height:44px;place-items:center;margin-bottom:10px;border:1px solid var(--ltm-line);border-radius:12px;color:var(--ltm-ink-3);font-size:18px}
.ltm-mg-inspector-empty h3{margin:0 0 3px;font-size:14px;font-weight:600;line-height:1.5}
.ltm-mg-inspector-empty p{margin:0;color:var(--ltm-ink-3);font-size:12px;line-height:1.55}
.ltm-mg-inspector-head{display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--ltm-ink-3);font-size:11px}
.ltm-mg-inspector-head button{display:grid;width:26px;height:26px;place-items:center;border:0;border-radius:6px;color:var(--ltm-ink-3);background:transparent;font-size:16px;line-height:1;cursor:pointer}
.ltm-mg-inspector-head button:hover{color:var(--ltm-ink);background:var(--ltm-sunken)}
.ltm-mg-inspector-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:18px}
.ltm-mg-chip{display:inline-flex;flex-shrink:0;border:1px solid var(--ltm-line);border-radius:999px;padding:1px 8px;color:var(--ltm-ink-2);background:var(--ltm-sunken);font-size:11px;font-weight:500;line-height:17px;white-space:nowrap}
.ltm-mg-chip.muted{color:var(--ltm-ink-3)}
.ltm-mg-inspector-title{margin:11px 0 6px;font-size:14px;font-weight:600;line-height:1.5;overflow-wrap:anywhere;white-space:pre-wrap}
.ltm-mg-inspector-desc{margin:0 0 12px;color:var(--ltm-ink-2);font-size:12px;line-height:1.55;overflow-wrap:anywhere;white-space:pre-wrap}
.ltm-mg-inspector-meta{display:grid;gap:0;margin:0}
.ltm-mg-inspector-meta>div{display:grid;gap:2px;padding:9px 0;border-top:1px solid var(--ltm-line)}
.ltm-mg-inspector-meta dt{color:var(--ltm-ink-3);font-size:11px;line-height:1.4}
.ltm-mg-inspector-meta dd{margin:0;color:var(--ltm-ink-2);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.ltm-mg-inspector-meta code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.ltm-mg-inspector-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
@media (max-width:900px){.ltm-mg-layout{grid-template-columns:minmax(0,1fr);min-height:0}.ltm-mg-inspector{min-height:0}}
@media (max-width:620px){.ltm-mg-toolbar,.ltm-mg-footer{flex-wrap:wrap;padding:8px 12px}.ltm-mg-toolbar-right{justify-content:flex-start}.ltm-mg-legend{display:none}.ltm-mg-viewport{min-height:360px}.ltm-mg-svg,.ltm-mg-canvas{height:clamp(360px,60vw,440px)}}`,
      '.ltm-file-browser{display:grid;grid-template-columns:minmax(200px,280px) minmax(0,1fr);gap:12px;border:1px solid var(--ltm-line);border-radius:12px;background:var(--ltm-sunken);padding:10px}',
      '.ltm-file-list{display:flex;flex-direction:column;gap:4px;min-width:0;max-height:620px;overflow:auto;padding:2px;scrollbar-width:thin}',
      '.ltm-file-search{position:sticky;z-index:1;top:0;display:flex;align-items:center;gap:6px;padding-bottom:6px;background:var(--ltm-sunken)}',
      '.ltm-file-search .ltm-input{min-height:32px;font-size:12px}',
      '.ltm-file-search>span{flex:none;color:var(--ltm-ink-3);font-size:10.5px;font-variant-numeric:tabular-nums}',
      '.ltm-file-groups{display:flex;flex-direction:column;gap:8px}',
      '.ltm-file-group{display:flex;flex-direction:column;gap:4px}',
      '.ltm-file-group-head{appearance:none;display:flex;align-items:center;gap:9px;width:100%;border:1px solid var(--ltm-line);border-radius:9px;background:var(--ltm-surface);padding:8px 10px;color:var(--ltm-ink);text-align:left;cursor:pointer}',
      '.ltm-file-group-head:hover{border-color:var(--dsw-alias-label-dimmed)}',
      '.ltm-group-title{display:flex;min-width:0;flex:1;flex-direction:column;gap:1px}',
      '.ltm-group-title strong{overflow:hidden;font-size:12.5px;font-weight:600;line-height:1.4;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-group-title small{overflow:hidden;color:var(--ltm-ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;line-height:1.4;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-group-count{flex:none;border-radius:999px;background:var(--ltm-sunken);padding:1px 7px;color:var(--ltm-ink-3);font-size:10.5px;font-weight:600;line-height:16px;font-variant-numeric:tabular-nums}',
      '.ltm-chevron{flex:none;width:10px;color:var(--ltm-ink-3);font-size:10px;font-style:normal;line-height:1;text-align:center}',
      '.ltm-group-files{display:flex;flex-direction:column;gap:4px}',
      '.ltm-file-item{appearance:none;display:flex;align-items:center;gap:9px;width:100%;border:1px solid transparent;border-radius:8px;background:transparent;padding:7px 9px;color:var(--ltm-ink);text-align:left;cursor:pointer}',
      '.ltm-file-item:hover{border-color:var(--ltm-line);background:var(--ltm-surface)}',
      '.ltm-file-item.active{border-color:color-mix(in srgb,#21a366 46%,var(--ltm-line));background:var(--ltm-accent-soft);box-shadow:inset 2px 0 0 var(--ltm-accent)}',
      '.ltm-file-item>i{display:grid;width:21px;height:21px;flex:none;place-items:center;border-radius:6px;background:var(--ltm-accent-soft);color:var(--ltm-accent);font-size:9px;font-style:normal;font-weight:700}',
      '.ltm-file-item>i.knowledge{background:color-mix(in srgb,#5b5bd6 12%,transparent);color:var(--ltm-knowledge)}',
      '.ltm-file-item>span{min-width:0;flex:1}',
      '.ltm-file-item strong{display:block;overflow:hidden;font-size:12px;font-weight:500;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-file-item small{display:block;overflow:hidden;color:var(--ltm-ink-3);font-size:10.5px;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-file-limit{padding:7px;color:var(--ltm-ink-3);font-size:10.5px;text-align:center}',
      '.ltm-document{display:flex;min-width:0;flex-direction:column;overflow:hidden;border:1px solid var(--ltm-line);border-radius:10px;background:var(--ltm-surface)}',
      '.ltm-document-head{position:sticky;z-index:1;top:0;border-bottom:1px solid var(--ltm-line);background:color-mix(in srgb,var(--ltm-surface) 92%,transparent);padding:12px 16px;backdrop-filter:blur(10px)}',
      '.ltm-document-head span{color:var(--ltm-ink-3);font-size:10px}',
      '.ltm-document-head h3{margin:2px 0;font-size:15px;font-weight:640;line-height:1.4;overflow-wrap:anywhere}',
      '.ltm-document-head code{display:block;overflow:hidden;color:var(--ltm-ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-frontmatter,.ltm-document-content{padding:14px 16px}',
      '.ltm-frontmatter{border-bottom:1px solid var(--ltm-line);background:var(--ltm-sunken)}',
      '.ltm-frontmatter h4,.ltm-document-content h4{margin-bottom:10px;color:var(--ltm-ink-3);font-size:10.5px;font-weight:600}',
      '.ltm-frontmatter dl{display:grid;gap:7px;margin:0}',
      '.ltm-frontmatter dl>div{display:grid;grid-template-columns:minmax(76px,max-content) minmax(0,1fr);gap:14px}',
      '.ltm-frontmatter dt{color:var(--ltm-ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;font-weight:600}',
      '.ltm-frontmatter dd{margin:0;overflow-wrap:anywhere;font-size:11.5px;line-height:1.5;white-space:pre-wrap}',
      '.ltm-document-content{padding-bottom:32px}',
      '.ltm-markdown{font-size:13px;line-height:1.7;overflow-wrap:anywhere}',
      '.ltm-markdown pre{overflow:auto;max-width:100%}',
      '.ltm-relations{border-bottom:1px solid var(--ltm-line);background:var(--ltm-sunken);padding:13px 16px}',
      '.ltm-relations h4{margin:0 0 9px;color:var(--ltm-ink-3);font-size:10.5px;font-weight:600}',
      '.ltm-relation-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
      '.ltm-relation-group{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}',
      '.ltm-relation-group>span{flex:none;color:var(--ltm-ink-3);font-size:10.5px}',
      '.ltm-relation{appearance:none;max-width:220px;overflow:hidden;border:1px solid color-mix(in srgb,#5b5bd6 26%,var(--ltm-line));border-radius:999px;background:color-mix(in srgb,#5b5bd6 7%,transparent);padding:2px 9px;color:var(--ltm-knowledge);font-size:11px;line-height:17px;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}',
      '.ltm-relation:hover{border-color:color-mix(in srgb,#5b5bd6 50%,var(--ltm-line))}',
      '.ltm-relation-empty{color:var(--ltm-ink-3);font-size:11px;font-style:normal}',

      '.ltm-search-bar{display:flex;align-items:center;gap:8px}',
      '.ltm-result-card{border:1px solid var(--ltm-line);border-radius:11px;background:var(--ltm-surface);padding:12px 14px}',
      '.ltm-result-card.is-running{border-color:var(--ltm-accent);background:var(--ltm-accent-soft);box-shadow:inset 3px 0 0 var(--ltm-accent)}',
      '.ltm-badge.run{border-color:var(--ltm-accent);background:var(--ltm-accent);color:var(--ltm-surface)}',
      '.ltm-badge.run i{background:var(--ltm-surface);box-shadow:none}',
      '.ltm-result-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.ltm-result-path{flex:1 1 180px;min-width:0;overflow:hidden;border:0;background:none;padding:0;color:var(--ltm-accent);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.5;text-align:left;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}',
      '.ltm-result-path:hover{text-decoration:underline}',
      '.ltm-result-heading{margin:6px 0 0;color:var(--ltm-ink-3);font-size:11px;line-height:1.5}',
      '.ltm-result-body{margin-top:8px}',

      '.ltm-settings-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;border-bottom:1px solid var(--ltm-line);padding:4px 0 12px}',
      '.ltm-settings-status{display:flex;flex:1 0 100%;min-width:0;align-items:center;gap:8px;color:var(--ltm-ink-2);font-size:12px;line-height:1.5}',
      '.ltm-settings-status code{min-width:0;overflow:hidden;color:var(--ltm-ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;text-overflow:ellipsis;white-space:nowrap}',
      '.ltm-dot{width:8px;height:8px;flex:none;border-radius:50%;background:var(--ltm-ink-3)}',
      '.ltm-dot.ok{background:var(--ltm-accent)}',
      '.ltm-pending{flex:none;border-radius:999px;background:var(--ltm-warn-soft);padding:1px 8px;color:var(--ltm-warn);font-size:11px;font-weight:500;line-height:17px;white-space:nowrap}',
      '.ltm-settings-section{border:1px solid var(--ltm-line);border-radius:12px;background:var(--ltm-surface);padding:14px 16px}',
      '.ltm-settings-section h4{font-size:13px;font-weight:640;line-height:1.5}',
      '.ltm-settings-section>p{margin-top:3px;color:var(--ltm-ink-3);font-size:12px;line-height:1.55}',
      '.ltm-settings-summary{display:block;cursor:pointer;list-style:none}',
      '.ltm-settings-summary::-webkit-details-marker{display:none}',
      '.ltm-settings-summary h4{position:relative;padding-right:18px}',
      '.ltm-settings-summary h4:after{position:absolute;top:0;right:2px;color:var(--ltm-ink-3);font-size:10px;font-weight:400;content:"▾"}',
      '.ltm-settings-section:not([open]) .ltm-settings-summary h4:after{content:"▸"}',
      '.ltm-settings-fields{display:flex;flex-direction:column}',
      '.ltm-field{display:flex;flex-direction:column;gap:6px;padding:12px 0}',
      '.ltm-field+.ltm-field,.ltm-check+.ltm-field,.ltm-field+.ltm-check,.ltm-check+.ltm-check{border-top:1px solid var(--ltm-line)}',
      '.ltm-field label{color:var(--ltm-ink);font-size:13px;font-weight:500;line-height:1.5}',
      '.ltm-field small{color:var(--ltm-ink-3);font-size:12px;line-height:1.5}',
      '.ltm-check{display:flex;flex-wrap:wrap;align-items:center;gap:9px;padding:12px 0;color:var(--ltm-ink);font-size:13px;line-height:1.5;cursor:pointer}',
      '.ltm-check input{flex:none;margin:0;accent-color:#21a366}',
      '.ltm-check small{flex:1 1 100%;padding-left:24px;color:var(--ltm-ink-3);font-size:12px;line-height:1.5}',
      '.ltm-mode-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;border-top:1px solid var(--ltm-line);padding:10px 0}',
      '.ltm-mode-row .ltm-check{flex:1 1 220px;border-top:0;padding:0}',
      '.ltm-mode-row .ltm-select{flex:none;width:200px;margin-left:auto}',
      '.ltm-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;border-top:1px solid var(--ltm-line);padding:12px 0 4px}',
      '.ltm-actions .ltm-saved{flex:1 1 160px;min-width:0;color:var(--ltm-accent);font-size:12px;line-height:1.5}',
      '.ltm-reset{appearance:none;border:0;background:none;padding:0;color:var(--ltm-ink-2);font-size:12px;line-height:1.5;cursor:pointer}',
      '.ltm-reset:hover:not(:disabled){color:var(--ltm-ink)}',
      '.ltm-reset:disabled{opacity:.4;cursor:default}',

      '@media (max-width:760px){',
      '.ltm-page-header{flex-wrap:wrap;gap:10px}',
      '.ltm-header-actions{justify-content:flex-start;width:100%}',
      '.ltm-core{padding:16px 16px 16px 18px}',
      '.ltm-core-facts{grid-template-columns:repeat(2,minmax(0,1fr))}',
      '.ltm-stats{grid-template-columns:repeat(2,minmax(0,1fr))}',
      '.ltm-stat:nth-child(3){border-left:0}',
      '.ltm-stat:nth-child(n+3){border-top:1px solid var(--ltm-line)}',
      '.ltm-grid-2{grid-template-columns:minmax(0,1fr)}',
      '.ltm-components{grid-template-columns:minmax(0,1fr)}',
      '.ltm-file-browser{grid-template-columns:minmax(0,1fr)}',
      '.ltm-file-list{max-height:280px}',
      '.ltm-relation-row{grid-template-columns:minmax(0,1fr)}',
      '}',
      '@media (max-width:520px){',
      '.ltm-page-header h2{font-size:20px}',
      '.ltm-tabs{gap:0}',
      '.ltm-tab{padding:9px 10px;font-size:12.5px}',
      '.ltm-core-title h3{font-size:15.5px}',
      '.ltm-meter-value{font-size:23px}',
      '.ltm-flow{grid-template-columns:minmax(0,1fr);gap:7px}',
      '.ltm-flow-step:not(:last-child):after{display:none}',
      '.ltm-card{padding:13px 14px}',
      '.ltm-file-browser{padding:8px}',
      '.ltm-document-head,.ltm-frontmatter,.ltm-document-content,.ltm-relations{padding-left:12px;padding-right:12px}',
      '.ltm-details-body{grid-template-columns:minmax(0,1fr)}',
      '.ltm-search-bar{flex-wrap:wrap}',
      '.ltm-search-bar .ltm-input{flex:1 1 200px}',
      '.ltm-settings-section{padding:12px 13px}',
      '}',
      '@media (prefers-reduced-motion:reduce){',
      '.ltm-page *{transition:none!important;animation:none!important}',
      '}',
    ].join('\n')
    function ensureLtmTheme() {
      if (typeof document === 'undefined') return
      const legacy = document.getElementById('ltm-reme-theme')
      if (legacy !== null) legacy.remove()
      const existing = document.getElementById(LTM_STYLE_ID)
      if (existing !== null) {
        if (existing.textContent !== LTM_CSS) existing.textContent = LTM_CSS
        return
      }
      const sheet = document.createElement('style')
      sheet.id = LTM_STYLE_ID
      sheet.textContent = LTM_CSS
      document.head.appendChild(sheet)
    }
    ensureLtmTheme()

    /** Inline styles kept only where a value must be computed at render time. */
    const S = {
      svg: { width: '100%', height: '300px', display: 'block' },
      ol: { margin: 0, paddingLeft: '20px', listStyle: 'disc' },
    }

    /** Call one Host route. */
    async function api(name, body) {
      const response = await fetch(`api/long-term-memory/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      const payload = await response.json().catch(() => null)
      if (!payload || payload.ok !== true) {
        throw new Error(payload?.error?.message || `HTTP ${response.status}`)
      }
      return payload.value
    }

    /** Normalize epoch ms / epoch-ms string / ISO timestamp to epoch ms (0 = never). */
    function epochLike(value) {
      if (typeof value === 'number') return Number.isFinite(value) ? value : 0
      if (typeof value === 'string') {
        const text = value.trim()
        if (text.length === 0) return 0
        if (/^\d{10,}$/.test(text)) return Number(text)
        const parsed = Date.parse(text)
        return Number.isFinite(parsed) ? parsed : 0
      }
      return 0
    }

    function formatTime(value) {
      const ms = epochLike(value)
      if (!Number.isFinite(ms) || ms <= 0) return TEXT.never
      return new Date(ms).toLocaleString()
    }

    function formatBytes(value) {
      const bytes = Math.max(0, Number(value) || 0)
      if (bytes < 1024) return `${Math.round(bytes)} B`
      const kb = bytes / 1024
      return `${kb >= 10 ? kb.toFixed(0) : kb.toFixed(1)} KB`
    }

    function sectionLabel(section) {
      if (section.kind && KIND_LABELS[section.kind]) return KIND_LABELS[section.kind]
      return section.title || section.kind || TEXT.kindStableFact
    }

    /** Normalize the core-memory status fields from the overview payload. */
    function normalizeCore(data) {
      const bytes = Math.max(0, Number(data?.coreBytes) || 0)
      const limit = Math.max(0, Number(data?.coreLimit) || 0)
      const ratio = limit > 0 ? bytes / limit : 0
      const rawSections = Array.isArray(data?.coreSections) ? data.coreSections : []
      const sections = rawSections
        .filter((section) => section !== null && typeof section === 'object')
        .map((section, index) => ({
          key: `${section.kind ?? section.title ?? 'section'}-${index}`,
          kind: typeof section.kind === 'string' ? section.kind : '',
          title: typeof section.title === 'string' ? section.title.trim() : '',
          entries: Math.max(0, Number(section.entries ?? section.count) || 0),
          bytes: Math.max(0, Number(section.bytes) || 0),
        }))
      const rawEntries = Number(data?.coreEntries)
      const entries = Number.isFinite(rawEntries) && rawEntries >= 0
        ? rawEntries
        : sections.reduce((sum, section) => sum + section.entries, 0)
      const pressure = data?.pressure !== null && typeof data?.pressure === 'object' ? data.pressure : null
      const level = limit <= 0
        ? 'off'
        : pressure !== null || ratio >= 1
          ? 'full'
          : ratio >= 0.8
            ? 'warn'
            : 'ok'
      return {
        bytes,
        limit,
        ratio,
        entries,
        sections,
        pressure,
        level,
        lastReviewAt: epochLike(data?.lastCoreReviewAt),
        remaining: Math.max(0, limit - bytes),
      }
    }

    /** Split YAML frontmatter from the markdown body. */
    function parseDocument(text) {
      const src = String(text ?? '')
      if (!src.startsWith('---')) return { entries: [], body: src }
      const closing = src.indexOf('\n---', 3)
      if (closing === -1) return { entries: [], body: src }
      const head = src.slice(3, closing)
      const body = src.slice(closing + 4).replace(/^\r?\n/, '')
      const entries = []
      let current = null
      for (const rawLine of head.split('\n')) {
        const line = rawLine.replace(/\s+$/, '')
        if (line.trim().length === 0) continue
        const pair = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line)
        if (pair !== null) {
          current = { key: pair[1], values: pair[2].length > 0 ? [pair[2]] : [] }
          entries.push(current)
          continue
        }
        const item = /^\s*-\s*(.*)$/.exec(line)
        if (item !== null && current !== null) {
          current.values.push(item[1])
          continue
        }
        if (current !== null) current.values.push(line.trim())
      }
      return {
        entries: entries.map((entry) => ({
          key: entry.key,
          value: entry.values.map((value) => String(value).replace(/^['"]|['"]$/g, '')).join(', '),
        })),
        body,
      }
    }

    /** File name of a memory-relative path. */
    function fileNameOf(relPath) {
      const parts = String(relPath ?? '').split('/')
      return parts[parts.length - 1] || relPath || ''
    }

    /**
     * Keep one broken markdown tree from blanking the whole panel: React has no
     * implicit boundary around a slot, so a throw inside MarkdownText would unmount
     * the settings section entirely.
     */
    class MarkdownBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }

      static getDerivedStateFromError() {
        return { failed: true }
      }

      componentDidCatch() {
        /* the fallback below is the whole recovery */
      }

      render() {
        return this.state.failed ? this.props.fallback : this.props.children
      }
    }

    /** Labels the primitive expects for inline code copy and footnotes. */
    function markdownLabels() {
      return {
        code: { copyLabel: ZH ? '复制' : 'Copy', copiedLabel: ZH ? '已复制' : 'Copied' },
        footnotes: ZH ? '脚注' : 'Footnotes',
      }
    }

    /**
     * Encode a stored Auto Dream route for the model `<select>`.
     * '' means "follow the Agent default model".
     */
    function routeValueOf(route) {
      const provider = typeof route?.provider === 'string' ? route.provider.trim() : ''
      const model = typeof route?.model === 'string' ? route.model.trim() : ''
      return provider.length > 0 && model.length > 0 ? `${provider}/${model}` : ''
    }

    /** Decode one `<select>` value back into `{provider, model}`. */
    function parseRouteValue(value) {
      const text = typeof value === 'string' ? value.trim() : ''
      const at = text.indexOf('/')
      if (at <= 0 || at === text.length - 1) return { provider: '', model: '' }
      return { provider: text.slice(0, at).trim(), model: text.slice(at + 1).trim() }
    }

    /** Render markdown through the host primitive, or a preformatted fallback. */
    function markdownBlock(text, key) {
      const body = String(text ?? '')
      const fallback = h('pre', { key, style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit' } }, body)
      if (MarkdownText === null) return fallback
      return h(MarkdownBoundary, { key, fallback }, h(MarkdownText, { text: body, labels: markdownLabels() }))
    }

    const badge = (tone, text) => h('span', { className: `ltm-badge ${tone}` }, h('i'), text)

    const flowStep = (index, label, key) => h(
      'div',
      { key, className: 'ltm-flow-step' },
      h('span', null, String(index)),
      h('strong', null, label),
    )

    const flow = (steps) => h('div', { className: 'ltm-flow' }, ...steps)

    const GRAPH_W = 820
    const GRAPH_H = 440

    function hashText(text) {
      let hash = 2166136261
      for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index)
        hash = Math.imul(hash, 16777619)
      }
      return hash >>> 0
    }

    function graphCategory(node) {
      const id = String(node?.id ?? '')
      if (id === 'MEMORY.md' || node?.group === 'core') return { key: 'core', bucket: 'core', color: '#ffd166' }
      if (id.startsWith('digest/')) {
        const part = id.split('/')[1]
        if (part === 'procedure') return { key: 'procedure', bucket: 'digest', color: '#8f8cff' }
        if (part === 'wiki') return { key: 'wiki', bucket: 'digest', color: '#35d3c3' }
        if (part === 'personal') return { key: 'personal', bucket: 'digest', color: '#ff8a5b' }
        return { key: 'knowledge', bucket: 'digest', color: '#7f9dff' }
      }
      if (id.startsWith('memory/') || node?.group === 'daily-note' || node?.group === 'daily-index') {
        return { key: 'daily', bucket: 'daily', color: '#5aa9ff' }
      }
      if (node?.group === 'digest') return { key: 'knowledge', bucket: 'digest', color: '#7f9dff' }
      return { key: 'other', bucket: 'other', color: '#8f9bc0' }
    }

    function graphCategoryLabel(key, t) {
      if (key === 'core' || key === 'space') return t.graphCatCore
      if (key === 'procedure') return t.graphCatProcedure
      if (key === 'wiki') return t.graphCatWiki
      if (key === 'personal') return t.graphCatPersonal
      if (key === 'daily') return t.graphCatDaily
      if (key === 'knowledge') return t.graphKnowledge
      return t.graphCatOther
    }

    function graphShortName(value) {
      const name = String(value ?? '')
      const limit = /[\u3400-\u9fff]/.test(name) ? 11 : 18
      return name.length > limit ? `${name.slice(0, limit)}…` : name
    }

    const MG_W = 930
    const MG_H = 520
    const MG_MAX_NODES = 60
    const MG_MAX_EDGES = 180
    const MG_MAX_EDGES_3D = 240
    const MG_CATEGORY_ORDER = ['space', 'procedure', 'wiki', 'personal', 'knowledge', 'daily', 'other']
    const MG_EDGE_COLORS = { scope: '#708199', temporal: '#87909f', semantic: '#4d7cfe' }
    const MG_EDGE_PRIORITY = { scope: 0, semantic: 1, temporal: 2 }

    function mgTruncate(value, limit) {
      const text = String(value ?? '').replace(/\s+/gu, ' ')
      return text.length > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text
    }

    function mgNodeColor(category) {
      if (category === 'procedure') return '#4d7cfe'
      if (category === 'wiki') return '#19a77d'
      if (category === 'personal') return '#a879e1'
      if (category === 'daily') return '#708199'
      if (category === 'knowledge') return '#2b9db9'
      return '#8290a8'
    }

    function mgClusterColor(category) {
      if (category === 'space' || category === 'core') return '#d8a624'
      return mgNodeColor(category)
    }

    function mgPrepareGraph(nodes, edges) {
      const sourceNodes = Array.isArray(nodes) ? nodes : []
      const sourceEdges = Array.isArray(edges) ? edges : []
      const degree = new Map()
      for (const edge of sourceEdges) {
        if (!edge || edge.from === edge.to) continue
        degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1)
        degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1)
      }
      const mappedNodes = sourceNodes.map((node) => {
        const isCore = node.id === 'MEMORY.md' || node.group === 'core'
        const category = isCore ? 'space' : graphCategory(node).key
        return {
          id: String(node.id),
          content: String(node.name || node.id),
          path: String(node.id),
          group: String(node.group || ''),
          description: String(node.description || ''),
          kind: isCore ? 'space' : 'memory',
          category,
          color: mgClusterColor(category),
          importance: degree.get(node.id) ?? 0,
        }
      })
      const categoryById = new Map(mappedNodes.map((node) => [node.id, node.category]))
      const digestKeys = new Set(['procedure', 'wiki', 'personal', 'knowledge'])
      const mappedEdges = []
      for (const edge of sourceEdges) {
        if (!edge || edge.from === edge.to) continue
        if (!categoryById.has(edge.from) || !categoryById.has(edge.to)) continue
        const source = categoryById.get(edge.from)
        const target = categoryById.get(edge.to)
        const type = source === 'space' || target === 'space'
          ? 'scope'
          : digestKeys.has(source) && digestKeys.has(target)
            ? 'semantic'
            : 'temporal'
        mappedEdges.push({ sourceId: String(edge.from), targetId: String(edge.to), type })
      }
      return { nodes: mappedNodes, edges: mappedEdges }
    }

    function mgVisible2D(graph) {
      const nodes = graph.nodes.slice(0, MG_MAX_NODES)
      const visibleIds = new Set(nodes.map((node) => node.id))
      const edges = graph.edges
        .filter((edge) => edge.sourceId !== edge.targetId && visibleIds.has(edge.sourceId) && visibleIds.has(edge.targetId))
        .sort((a, b) => (MG_EDGE_PRIORITY[a.type] ?? 9) - (MG_EDGE_PRIORITY[b.type] ?? 9))
        .slice(0, MG_MAX_EDGES)
      return { nodes, edges }
    }

    function mgVisible3D(graph, selectedId) {
      const degree = new Map()
      for (const edge of graph.edges) {
        degree.set(edge.sourceId, (degree.get(edge.sourceId) ?? 0) + 1)
        degree.set(edge.targetId, (degree.get(edge.targetId) ?? 0) + 1)
      }
      const directNeighbors = new Set()
      if (selectedId !== undefined) {
        for (const edge of graph.edges) {
          if (edge.sourceId === selectedId) directNeighbors.add(edge.targetId)
          else if (edge.targetId === selectedId) directNeighbors.add(edge.sourceId)
        }
      }
      const score = (node) => {
        if (node.id === selectedId) return 10000
        if (node.kind === 'space') return 5000 + (degree.get(node.id) ?? 0)
        if (directNeighbors.has(node.id)) return 2000 + (degree.get(node.id) ?? 0)
        return (degree.get(node.id) ?? 0) * 10 + Math.min(6, node.importance ?? 0)
      }
      const nodes = [...graph.nodes]
        .sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))
        .slice(0, MG_MAX_NODES)
      const visibleIds = new Set(nodes.map((node) => node.id))
      const edges = graph.edges
        .filter((edge) => edge.sourceId !== edge.targetId && visibleIds.has(edge.sourceId) && visibleIds.has(edge.targetId))
        .sort((a, b) => (MG_EDGE_PRIORITY[a.type] ?? 9) - (MG_EDGE_PRIORITY[b.type] ?? 9))
        .slice(0, MG_MAX_EDGES_3D)
      return { nodes, edges, neighborIds: directNeighbors }
    }

    function mgActiveAnchors(grouped) {
      const categories = [...grouped.keys()].sort((left, right) => {
        const li = MG_CATEGORY_ORDER.indexOf(left)
        const ri = MG_CATEGORY_ORDER.indexOf(right)
        return (li < 0 ? MG_CATEGORY_ORDER.length : li) - (ri < 0 ? MG_CATEGORY_ORDER.length : ri)
      })
      const centerX = (62 + MG_W - 104) / 2
      const centerY = (104 + MG_H - 54) / 2
      const anchors = new Map()
      if (categories.length === 1) {
        anchors.set(categories[0], mgClampPosition({ x: centerX, y: centerY }))
        return anchors
      }
      categories.forEach((category, index) => {
        const angle = -Math.PI / 2 + (index / categories.length) * Math.PI * 2
        anchors.set(category, mgClampPosition({
          x: centerX + Math.cos(angle) * Math.min(235, 108 + categories.length * 21),
          y: centerY + Math.sin(angle) * Math.min(144, 68 + categories.length * 13),
        }))
      })
      return anchors
    }

    function mgClampPosition(position) {
      const x = Math.min(MG_W - 104, Math.max(62, position.x))
      const minY = x > 300 ? 104 : 72
      return {
        x,
        y: Math.min(MG_H - 54, Math.max(minY, position.y)),
      }
    }

    function mgNaturalPositions(nodes, edges) {
      const positions = new Map()
      const grouped = new Map()
      for (const node of nodes) {
        const category = node.category ?? 'other'
        if (!grouped.has(category)) grouped.set(category, [])
        grouped.get(category).push(node)
      }
      const anchors = mgActiveAnchors(grouped)
      for (const [category, items] of grouped) {
        const anchor = anchors.get(category) ?? { x: MG_W / 2, y: MG_H / 2 }
        items.forEach((node, index) => {
          const seed = hashText(node.id)
          const angle = index * 2.399963 + ((seed % 37) / 37) * 0.4
          const radius = items.length === 1 ? 0 : 24 + Math.sqrt(index + 1) * 35
          positions.set(node.id, mgClampPosition({
            x: anchor.x + Math.cos(angle) * radius,
            y: anchor.y + Math.sin(angle) * radius,
          }))
        })
      }
      const velocities = new Map(nodes.map((node) => [node.id, { x: 0, y: 0 }]))
      const visibleIds = new Set(nodes.map((node) => node.id))
      const visibleEdges = edges.filter((edge) => visibleIds.has(edge.sourceId) && visibleIds.has(edge.targetId))
      for (let iteration = 0; iteration < 150; iteration += 1) {
        const cooling = 1 - iteration / 180
        for (let leftIndex = 0; leftIndex < nodes.length; leftIndex += 1) {
          const left = nodes[leftIndex]
          const leftPosition = positions.get(left.id)
          const leftVelocity = velocities.get(left.id)
          for (let rightIndex = leftIndex + 1; rightIndex < nodes.length; rightIndex += 1) {
            const right = nodes[rightIndex]
            const rightPosition = positions.get(right.id)
            const rightVelocity = velocities.get(right.id)
            let dx = leftPosition.x - rightPosition.x
            let dy = leftPosition.y - rightPosition.y
            if (dx === 0 && dy === 0) {
              dx = ((hashText(left.id) % 13) - 6) || 1
              dy = ((hashText(right.id) % 11) - 5) || -1
            }
            const distanceSquared = Math.max(100, dx * dx + dy * dy)
            const distance = Math.sqrt(distanceSquared)
            const repulsion = Math.min(9, 18000 / distanceSquared) * cooling
            const collision = distance < 66 ? (66 - distance) * 0.08 : 0
            const force = repulsion + collision
            const forceX = (dx / distance) * force
            const forceY = (dy / distance) * force
            leftVelocity.x += forceX
            leftVelocity.y += forceY
            rightVelocity.x -= forceX
            rightVelocity.y -= forceY
          }
        }
        for (const edge of visibleEdges) {
          const source = positions.get(edge.sourceId)
          const target = positions.get(edge.targetId)
          const sourceVelocity = velocities.get(edge.sourceId)
          const targetVelocity = velocities.get(edge.targetId)
          const dx = target.x - source.x
          const dy = target.y - source.y
          const distance = Math.max(1, Math.hypot(dx, dy))
          const sparseScale = nodes.length <= 3 ? 2 : nodes.length <= 8 ? 1.45 : 1
          const desired = (edge.type === 'scope' ? 138 : edge.type === 'semantic' ? 118 : 106) * sparseScale
          const spring = (distance - desired) * 0.018 * cooling
          const forceX = (dx / distance) * spring
          const forceY = (dy / distance) * spring
          sourceVelocity.x += forceX
          sourceVelocity.y += forceY
          targetVelocity.x -= forceX
          targetVelocity.y -= forceY
        }
        for (const node of nodes) {
          const position = positions.get(node.id)
          const velocity = velocities.get(node.id)
          const anchor = anchors.get(node.category ?? 'other') ?? { x: MG_W / 2, y: MG_H / 2 }
          velocity.x += (anchor.x - position.x) * 0.0035 * cooling + (MG_W / 2 - position.x) * 0.0008
          velocity.y += (anchor.y - position.y) * 0.0035 * cooling + (MG_H / 2 - position.y) * 0.0008
          velocity.x = Math.max(-12, Math.min(12, velocity.x * 0.76))
          velocity.y = Math.max(-12, Math.min(12, velocity.y * 0.76))
          positions.set(node.id, mgClampPosition({ x: position.x + velocity.x, y: position.y + velocity.y }))
        }
      }
      return positions
    }

    function mgUniformPositions(nodes) {
      const positions = new Map()
      const ordered = [...nodes].sort((left, right) => {
        const li = MG_CATEGORY_ORDER.indexOf(left.category ?? 'other')
        const ri = MG_CATEGORY_ORDER.indexOf(right.category ?? 'other')
        return li === ri ? left.id.localeCompare(right.id) : li - ri
      })
      const columns = Math.max(1, Math.ceil(Math.sqrt(ordered.length * 1.65)))
      const rows = Math.max(1, Math.ceil(ordered.length / columns))
      const cellWidth = (MG_W - 62 - 104) / columns
      const cellHeight = (MG_H - 104 - 54) / rows
      ordered.forEach((node, index) => {
        const row = Math.floor(index / columns)
        const column = index % columns
        const rowLength = Math.min(columns, ordered.length - row * columns)
        const rowOffset = (columns - rowLength) * cellWidth / 2
        positions.set(node.id, mgClampPosition({
          x: 62 + rowOffset + cellWidth * (column + 0.5),
          y: 104 + cellHeight * (row + 0.5),
        }))
      })
      return positions
    }

    function mgGraphPoint(svg, clientX, clientY) {
      const matrix = svg.getScreenCTM?.()
      if (matrix !== null && matrix !== undefined && typeof svg.createSVGPoint === 'function') {
        const point = svg.createSVGPoint()
        point.x = clientX
        point.y = clientY
        return mgClampPosition(point.matrixTransform(matrix.inverse()))
      }
      const bounds = svg.getBoundingClientRect()
      const width = bounds.width || MG_W
      const height = bounds.height || MG_H
      return mgClampPosition({
        x: (clientX - bounds.left) * MG_W / width,
        y: (clientY - bounds.top) * MG_H / height,
      })
    }

    function mgPositionsMatch(current, target) {
      if (current === target) return true
      if (current.size !== target.size) return false
      for (const [id, destination] of target) {
        const origin = current.get(id)
        if (origin === undefined) return false
        if (Math.abs(origin.x - destination.x) > 0.01 || Math.abs(origin.y - destination.y) > 0.01) return false
      }
      return true
    }

    function MemoryGraph2D(props) {
      const { graph, selectedId, onSelect, onClearSelection, quiet, onQuietChange, onOpen, t } = props
      const visibleNodes = useMemo(() => mgVisible2D(graph).nodes, [graph])
      const visibleIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes])
      const neighbors = useMemo(() => {
        if (!quiet || selectedId === undefined || !visibleIds.has(selectedId)) return undefined
        const result = new Set([selectedId])
        for (const edge of graph.edges) {
          if (edge.sourceId === selectedId) result.add(edge.targetId)
          if (edge.targetId === selectedId) result.add(edge.sourceId)
        }
        return result
      }, [quiet, selectedId, graph.edges, visibleIds])
      const nodeDisplay = useMemo(() => {
        const sparse = visibleNodes.length <= 12
        const map = new Map()
        for (const node of visibleNodes) {
          map.set(node.id, {
            label: mgTruncate(node.content, sparse ? 26 : 19),
            selectedLabel: mgTruncate(node.content, 34),
          })
        }
        return map
      }, [visibleNodes])
      const edges = useMemo(() => {
        return graph.edges
          .filter((edge) => visibleIds.has(edge.sourceId) && visibleIds.has(edge.targetId))
          .sort((a, b) => (MG_EDGE_PRIORITY[a.type] ?? 9) - (MG_EDGE_PRIORITY[b.type] ?? 9))
          .slice(0, MG_MAX_EDGES)
      }, [graph.edges, visibleIds])
      const curvedEdges = useMemo(() => {
        const groups = new Map()
        edges.forEach((edge, index) => {
          const key = [edge.sourceId, edge.targetId].sort().join('::')
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(index)
        })
        return edges.map((edge, index) => {
          const key = [edge.sourceId, edge.targetId].sort().join('::')
          const group = groups.get(key) ?? [index]
          const groupIndex = group.indexOf(index)
          return { edge, offset: (groupIndex - (group.length - 1) / 2) * 12 }
        })
      }, [edges])
      const layoutKey = useMemo(
        () => `${visibleNodes.map((node) => `${node.id}:${node.category}`).join('|')}::${edges.map((edge) => `${edge.sourceId}>${edge.targetId}:${edge.type}`).join('|')}`,
        [visibleNodes, edges],
      )
      const naturalLayout = useMemo(() => mgNaturalPositions(visibleNodes, edges), [layoutKey])
      const uniformLayout = useMemo(() => mgUniformPositions(visibleNodes), [visibleNodes])
      const [positions, setPositions] = useState(() => naturalLayout)
      const [layoutMode, setLayoutMode] = useState('natural')
      const layoutModeRef = useRef('natural')
      layoutModeRef.current = layoutMode
      const positionsRef = useRef(positions)
      const appliedLayoutKeyRef = useRef(layoutKey)
      const animationRef = useRef(null)
      const dragRef = useRef(null)

      const commitPositions = useCallback((next) => {
        positionsRef.current = next
        setPositions(next)
      }, [])

      const cancelAnimation = useCallback(() => {
        if (animationRef.current !== null && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(animationRef.current)
        }
        animationRef.current = null
      }, [])

      const animateTo = useCallback((target, mode) => {
        cancelAnimation()
        setLayoutMode(mode)
        const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
        if (prefersReducedMotion || mgPositionsMatch(positionsRef.current, target) || typeof window.requestAnimationFrame !== 'function') {
          if (positionsRef.current !== target) commitPositions(target)
          return
        }
        const start = new Map(positionsRef.current)
        const startedAt = performance.now()
        const tick = (time) => {
          const progress = Math.min(1, (time - startedAt) / 620)
          const eased = 1 - Math.pow(1 - progress, 3)
          const next = new Map()
          for (const [id, destination] of target) {
            const origin = start.get(id) ?? { x: MG_W / 2, y: MG_H / 2 }
            next.set(id, {
              x: origin.x + (destination.x - origin.x) * eased,
              y: origin.y + (destination.y - origin.y) * eased,
            })
          }
          commitPositions(next)
          if (progress < 1) animationRef.current = window.requestAnimationFrame(tick)
          else animationRef.current = null
        }
        animationRef.current = window.requestAnimationFrame(tick)
      }, [cancelAnimation, commitPositions])

      useEffect(() => {
        if (appliedLayoutKeyRef.current === layoutKey && mgPositionsMatch(positionsRef.current, naturalLayout)) return
        appliedLayoutKeyRef.current = layoutKey
        animateTo(naturalLayout, 'natural')
      }, [animateTo, layoutKey, naturalLayout])
      useEffect(() => () => cancelAnimation(), [cancelAnimation])

      const beginDrag = (event, nodeId) => {
        cancelAnimation()
        dragRef.current = { nodeId, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false }
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }
      const moveDrag = (event) => {
        const drag = dragRef.current
        const svg = event.currentTarget.ownerSVGElement
        if (drag === null || svg === null || drag.pointerId !== event.pointerId) return
        if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return
        drag.moved = true
        const point = mgGraphPoint(svg, event.clientX, event.clientY)
        const next = new Map(positionsRef.current)
        next.set(drag.nodeId, point)
        commitPositions(next)
        if (layoutModeRef.current !== 'custom') setLayoutMode('custom')
      }
      const endDrag = (event) => {
        const drag = dragRef.current
        if (drag === null || drag.pointerId !== event.pointerId) return
        const svg = event.currentTarget.ownerSVGElement
        if (drag.moved && svg !== null) {
          const next = new Map(positionsRef.current)
          next.set(drag.nodeId, mgGraphPoint(svg, event.clientX, event.clientY))
          commitPositions(next)
        }
        dragRef.current = null
        event.currentTarget.releasePointerCapture?.(event.pointerId)
        if (!drag.moved) onSelect?.(drag.nodeId)
      }
      const cancelDrag = (event) => {
        if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null
      }
      const nudge = (nodeId, dx, dy) => {
        cancelAnimation()
        const current = positionsRef.current.get(nodeId)
        if (current === undefined) return
        const next = new Map(positionsRef.current)
        next.set(nodeId, mgClampPosition({ x: current.x + dx, y: current.y + dy }))
        commitPositions(next)
        setLayoutMode('custom')
      }
      const layoutLabel = t[layoutMode === 'natural' ? 'graphLayoutNatural' : layoutMode === 'uniform' ? 'graphLayoutUniform' : 'graphLayoutCustom'] ?? layoutMode
      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'ltm-mg-controls', role: 'toolbar', 'aria-label': t.graphLayoutAria },
          h('span', { role: 'status' }, h('i', { 'aria-hidden': 'true' }), layoutLabel),
          onQuietChange ? h('button', { type: 'button', 'aria-pressed': quiet === true, 'data-active': quiet || undefined, onClick: () => onQuietChange(!quiet) }, t.graphQuietAction) : null,
          h('button', { type: 'button', 'data-active': layoutMode === 'natural' || undefined, onClick: () => animateTo(naturalLayout, 'natural') }, t.graphNaturalAction),
          h('button', { type: 'button', 'data-active': layoutMode === 'uniform' || undefined, onClick: () => animateTo(uniformLayout, 'uniform') }, t.graphUniformAction),
        ),
        h(
          'svg',
          {
            className: 'ltm-mg-svg',
            viewBox: `0 0 ${MG_W} ${MG_H}`,
            role: 'img',
            'data-quiet': quiet || undefined,
            'data-layout': layoutMode,
            'data-density': visibleNodes.length <= 12 ? 'sparse' : 'dense',
            'aria-label': t.graphAriaLabel,
            onClick: () => { if (quiet) onClearSelection?.() },
            onKeyDown: (event) => {
              if (quiet && selectedId !== undefined && event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                onClearSelection?.()
              }
            },
          },
          h(
            'defs',
            null,
            h('pattern', { id: 'ltm-mg-grid', width: 26, height: 26, patternUnits: 'userSpaceOnUse' },
              h('path', { d: 'M 26 0 L 0 0 0 26', className: 'ltm-mg-grid-line', fill: 'none' })),
            h('filter', { id: 'ltm-mg-glow', x: '-100%', y: '-100%', width: '300%', height: '300%' },
              h('feGaussianBlur', { stdDeviation: 4, result: 'blur' }),
              h('feMerge', null, h('feMergeNode', { in: 'blur' }), h('feMergeNode', { in: 'SourceGraphic' }))),
          ),
          h('rect', { width: MG_W, height: MG_H, className: 'ltm-mg-backdrop' }),
          !quiet ? h('rect', { width: MG_W, height: MG_H, fill: 'url(#ltm-mg-grid)' }) : null,
          ...curvedEdges.map(({ edge, offset }, index) => {
            const source = positions.get(edge.sourceId) ?? naturalLayout.get(edge.sourceId) ?? { x: MG_W / 2, y: MG_H / 2 }
            const target = positions.get(edge.targetId) ?? naturalLayout.get(edge.targetId) ?? { x: MG_W / 2, y: MG_H / 2 }
            const dx = target.x - source.x
            const dy = target.y - source.y
            const distance = Math.max(1, Math.hypot(dx, dy))
            const direction = edge.sourceId.localeCompare(edge.targetId) <= 0 ? 1 : -1
            const controlX = (source.x + target.x) / 2 - (dy / distance) * offset * direction
            const controlY = (source.y + target.y) / 2 + (dx / distance) * offset * direction
            return h('path', {
              key: `${edge.sourceId}-${edge.targetId}-${index}`,
              d: `M ${source.x} ${source.y} Q ${controlX} ${controlY} ${target.x} ${target.y}`,
              className: 'ltm-mg-edge',
              fill: 'none',
              'data-edge': edge.type,
              'data-dimmed': (neighbors !== undefined && !(neighbors.has(edge.sourceId) && neighbors.has(edge.targetId))) || undefined,
              'data-source-id': edge.sourceId,
              'data-target-id': edge.targetId,
            })
          }),
          ...visibleNodes.map((node, index) => {
            const nodeKey = node.id
            const position = positions.get(nodeKey) ?? naturalLayout.get(nodeKey) ?? { x: MG_W / 2, y: MG_H / 2 }
            const selected = selectedId === nodeKey
            const showLabel = selected || visibleNodes.length < 22 || index % 3 === 0
            const label = nodeDisplay.get(nodeKey)
            return h(
              'g',
              {
                key: nodeKey,
                className: 'ltm-mg-node',
                style: { '--node': node.color },
                transform: `translate(${position.x} ${position.y})`,
                role: 'button',
                tabIndex: 0,
                'aria-label': `${node.content} — ${node.path}`,
                'data-node-id': nodeKey,
                'data-kind': node.kind,
                'data-category': node.category,
                'data-selected': selected || undefined,
                'data-dimmed': (neighbors !== undefined && !neighbors.has(nodeKey)) || undefined,
                'data-dragging': dragRef.current?.nodeId === nodeKey || undefined,
                onPointerDown: (event) => beginDrag(event, nodeKey),
                onPointerMove: moveDrag,
                onPointerUp: endDrag,
                onPointerCancel: cancelDrag,
                onLostPointerCapture: cancelDrag,
                onClick: (event) => { if (quiet) event.stopPropagation(); onSelect?.(nodeKey) },
                onDoubleClick: (event) => { event.preventDefault(); onOpen?.(nodeKey) },
                onKeyDown: (event) => {
                  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect?.(nodeKey) }
                  else if (event.key === 'ArrowLeft') { event.preventDefault(); nudge(nodeKey, -12, 0) }
                  else if (event.key === 'ArrowRight') { event.preventDefault(); nudge(nodeKey, 12, 0) }
                  else if (event.key === 'ArrowUp') { event.preventDefault(); nudge(nodeKey, 0, -12) }
                  else if (event.key === 'ArrowDown') { event.preventDefault(); nudge(nodeKey, 0, 12) }
                },
              },
              node.kind === 'space'
                ? [
                    h('rect', { key: 'halo', x: selected ? -20 : -17, y: selected ? -15 : -13, width: selected ? 40 : 34, height: selected ? 30 : 26, rx: 9, className: 'ltm-mg-halo', filter: selected ? 'url(#ltm-mg-glow)' : undefined }),
                    h('circle', { key: 'core', r: selected ? 6 : 5, className: 'ltm-mg-core' }),
                  ]
                : [
                    h('circle', { key: 'halo', r: selected ? 17 : visibleNodes.length <= 12 ? 14 : 11, className: 'ltm-mg-halo', filter: selected ? 'url(#ltm-mg-glow)' : undefined }),
                    h('circle', { key: 'core', r: selected ? 7 : visibleNodes.length <= 12 ? 6 : 4.5, className: 'ltm-mg-core' }),
                  ],
              (selected || showLabel) && label
                ? h('text', { className: 'ltm-mg-label', x: visibleNodes.length <= 12 ? 19 : 15, y: 4 }, selected ? label.selectedLabel : label.label)
                : null,
              h('title', null, `${node.content}\n${node.path}`),
            )
          }),
        ),
      )
    }

    const MG3D_DEFAULT_CAMERA = { yaw: 0.42, pitch: 0.24, distance: 960 }
    const MG3D_FOCAL_LENGTH = 820
    const MG3D_SPHERE_RADIUS = 310

    function mgClamp(value, min, max) {
      return Math.max(min, Math.min(max, value))
    }

    function mgResolveColor(node) {
      if (node.kind === 'space') return node.color || '#d8a624'
      return node.color || '#8290a8'
    }

    function mgCompute3DLayout(nodes, edges) {
      const positions = new Map()
      if (nodes.length === 0) return positions
      const ids = nodes.map((node) => node.id)
      const indexById = new Map(ids.map((id, index) => [id, index]))
      const categoryAnchors = new Map()
      MG_CATEGORY_ORDER.forEach((category, index) => {
        const phi = Math.acos(1 - (2 * (index + 0.5)) / MG_CATEGORY_ORDER.length)
        const theta = Math.PI * (1 + Math.sqrt(5)) * index
        const radius = category === 'space' ? 0 : 175
        categoryAnchors.set(category, {
          x: radius * Math.sin(phi) * Math.cos(theta),
          y: radius * Math.sin(phi) * Math.sin(theta) * 0.78,
          z: radius * Math.cos(phi),
        })
      })
      const spaces = nodes.filter((node) => node.kind === 'space')
      const coords = nodes.map((node, index) => {
        if (node.kind === 'space') {
          if (spaces.length === 1) return { x: 0, y: 0, z: 0 }
          const spaceIndex = spaces.indexOf(node)
          const angle = (spaceIndex / spaces.length) * Math.PI * 2
          return { x: Math.cos(angle) * 95, y: ((spaceIndex % 2) * 2 - 1) * 28, z: Math.sin(angle) * 95 }
        }
        const anchor = categoryAnchors.get(node.category) ?? categoryAnchors.get('other')
        const value = hashText(node.id)
        const u = ((value & 0xff) / 255) * 2 - 1
        const v = (((value >>> 8) & 0xff) / 255) * 2 - 1
        const w = (((value >>> 16) & 0xff) / 255) * 2 - 1
        return {
          x: anchor.x + u * 86,
          y: anchor.y + v * 72,
          z: anchor.z + w * 86,
        }
      })
      const velocities = coords.map(() => ({ x: 0, y: 0, z: 0 }))
      const linkPairs = edges.flatMap((edge) => {
        const source = indexById.get(edge.sourceId)
        const target = indexById.get(edge.targetId)
        if (source === undefined || target === undefined) return []
        const rest = edge.type === 'scope' ? 145 : 120
        return [{ source, target, rest }]
      })
      const iterations = Math.min(64, Math.max(24, Math.round(90 - nodes.length * 0.6)))
      const singleSpaceHub = spaces.length === 1 ? indexById.get(spaces[0].id) : undefined
      for (let step = 0; step < iterations; step += 1) {
        const cooling = 1 - step / (iterations + 6)
        const forces = coords.map((point) => ({ x: -point.x * 0.018, y: -point.y * 0.018, z: -point.z * 0.018 }))
        for (let i = 0; i < coords.length; i += 1) {
          const a = coords[i]
          for (let j = i + 1; j < coords.length; j += 1) {
            const b = coords[j]
            const dx = a.x - b.x
            const dy = a.y - b.y
            const dz = a.z - b.z
            const distSq = dx * dx + dy * dy + dz * dz + 16
            const dist = Math.sqrt(distSq)
            const repulse = Math.min(28, 3600 / distSq) / dist
            const fx = dx * repulse
            const fy = dy * repulse
            const fz = dz * repulse
            forces[i].x += fx
            forces[i].y += fy
            forces[i].z += fz
            forces[j].x -= fx
            forces[j].y -= fy
            forces[j].z -= fz
          }
        }
        for (const link of linkPairs) {
          const a = coords[link.source]
          const b = coords[link.target]
          const dx = b.x - a.x
          const dy = b.y - a.y
          const dz = b.z - a.z
          const dist = Math.hypot(dx, dy, dz) || 1
          const stretch = (dist - link.rest) * 0.065
          const fx = (dx / dist) * stretch
          const fy = (dy / dist) * stretch
          const fz = (dz / dist) * stretch
          forces[link.source].x += fx
          forces[link.source].y += fy
          forces[link.source].z += fz
          forces[link.target].x -= fx
          forces[link.target].y -= fy
          forces[link.target].z -= fz
        }
        for (let i = 0; i < coords.length; i += 1) {
          if (i === singleSpaceHub) continue
          const velocity = velocities[i]
          const force = forces[i]
          velocity.x = (velocity.x + force.x) * 0.72 * cooling
          velocity.y = (velocity.y + force.y) * 0.72 * cooling
          velocity.z = (velocity.z + force.z) * 0.72 * cooling
          const point = coords[i]
          point.x += mgClamp(velocity.x, -26, 26)
          point.y += mgClamp(velocity.y, -26, 26)
          point.z += mgClamp(velocity.z, -26, 26)
          const magnitude = Math.hypot(point.x, point.y, point.z)
          if (magnitude > MG3D_SPHERE_RADIUS) {
            const pull = MG3D_SPHERE_RADIUS / magnitude
            point.x *= pull
            point.y *= pull
            point.z *= pull
          }
        }
      }
      for (let index = 0; index < ids.length; index += 1) positions.set(ids[index], coords[index])
      return positions
    }

    function mgProject3DPoint(point, camera, width, height) {
      const cosY = Math.cos(camera.yaw)
      const sinY = Math.sin(camera.yaw)
      const cosP = Math.cos(camera.pitch)
      const sinP = Math.sin(camera.pitch)
      const yawX = point.x * cosY - point.z * sinY
      const yawZ = point.x * sinY + point.z * cosY
      const pitchY = point.y * cosP - yawZ * sinP
      const pitchZ = point.y * sinP + yawZ * cosP
      const depth = camera.distance + pitchZ
      if (depth <= 48) return undefined
      const scale = (MG3D_FOCAL_LENGTH / depth) * (Math.min(width, height) / 520)
      return { sx: width / 2 + yawX * scale, sy: height / 2 + pitchY * scale, rz: pitchZ, scale }
    }

    function mgPickProjectedNode(projected, x, y) {
      for (let index = projected.length - 1; index >= 0; index -= 1) {
        const item = projected[index]
        const hitRadius = Math.max(12, item.radius + 6)
        if (Math.hypot(x - item.sx, y - item.sy) <= hitRadius) return item.node
      }
      return undefined
    }

    function mgReadPalette(canvas) {
      const style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(canvas) : undefined
      const pick = (names, fallback) => {
        if (style === undefined) return fallback
        for (const name of names) {
          const value = style.getPropertyValue(name).trim()
          if (value !== '') return value
        }
        return fallback
      }
      return {
        bg: pick(['--dsw-alias-bg-layer-1', '--ltm-surface'], '#ffffff'),
        surface: pick(['--dsw-alias-bg-module-platform', '--ltm-sunken'], 'rgba(128,128,128,0.12)'),
        text: pick(['--dsw-alias-label-primary', '--ltm-ink'], '#111827'),
        muted: pick(['--dsw-alias-label-secondary', '--ltm-ink-2'], '#4b5563'),
        faint: pick(['--dsw-alias-label-tertiary', '--ltm-ink-3'], '#9ca3af'),
        accent: pick(['--dsw-alias-state-business-primary', '--ltm-accent'], '#4d7cfe'),
      }
    }

    function MemoryGraph3D(props) {
      const { graph, selectedId, onSelect, onClearSelection, quiet, onQuietChange, t } = props
      const canvasRef = useRef(null)
      const paletteRef = useRef(null)
      const cameraRef = useRef({ ...MG3D_DEFAULT_CAMERA })
      const projectedRef = useRef([])
      const dragRef = useRef(null)
      const skipNextClickRef = useRef(false)
      const drawRef = useRef(() => undefined)
      const hoveredIdRef = useRef(undefined)
      const [hoveredId, setHoveredId] = useState(undefined)
      hoveredIdRef.current = hoveredId
      const [dragging, setDragging] = useState(false)
      const visible = useMemo(() => mgVisible3D(graph, selectedId), [graph, selectedId])
      const layout = useMemo(() => mgCompute3DLayout(visible.nodes, visible.edges), [visible])
      const nodeVisuals = useMemo(() => {
        const map = new Map()
        for (const node of visible.nodes) {
          const kind = node.kind === 'space' ? 'space' : 'memory'
          const baseRadius = kind === 'space' ? 11.5 : 5.2 + Math.min(3.5, (node.importance ?? 0) * 0.65)
          map.set(node.id, {
            kind,
            color: mgResolveColor(node),
            baseRadius,
            label: mgTruncate(node.content, kind === 'space' ? 24 : 20),
          })
        }
        return map
      }, [visible])
      const pickerNodes = useMemo(
        () => [...visible.nodes]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((node) => ({ key: node.id, label: mgTruncate(node.content, 80) })),
        [visible],
      )

      const draw = useCallback(() => {
        const canvas = canvasRef.current
        if (canvas === null) return
        let ctx = null
        try { ctx = canvas.getContext('2d') } catch { ctx = null }
        if (ctx === null) return
        const width = canvas.clientWidth > 0 ? canvas.clientWidth : 930
        const height = canvas.clientHeight > 0 ? canvas.clientHeight : 520
        const dpr = mgClamp(window.devicePixelRatio || 1, 1, 2)
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
          canvas.width = Math.round(width * dpr)
          canvas.height = Math.round(height * dpr)
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        const palette = paletteRef.current ?? (paletteRef.current = mgReadPalette(canvas))
        const camera = cameraRef.current
        const focusId = selectedId ?? hoveredId
        ctx.clearRect(0, 0, width, height)
        ctx.fillStyle = palette.bg
        ctx.fillRect(0, 0, width, height)
        const projectedById = new Map()
        const projectedList = []
        for (const node of visible.nodes) {
          const point = layout.get(node.id)
          const visual = nodeVisuals.get(node.id)
          if (point === undefined || visual === undefined) continue
          const projected = mgProject3DPoint(point, camera, width, height)
          if (projected === undefined) continue
          const item = { id: node.id, node, sx: projected.sx, sy: projected.sy, rz: projected.rz, scale: projected.scale, radius: mgClamp(visual.baseRadius * projected.scale, 3.5, 22) }
          projectedById.set(node.id, item)
          projectedList.push(item)
        }
        const drawableEdges = visible.edges
          .flatMap((edge) => {
            const source = projectedById.get(edge.sourceId)
            const target = projectedById.get(edge.targetId)
            return source === undefined || target === undefined ? [] : [{ edge, source, target, depth: (source.rz + target.rz) / 2 }]
          })
          .sort((a, b) => b.depth - a.depth)
        ctx.save()
        let dashed = false
        for (const { edge, source, target, depth } of drawableEdges) {
          const connected = focusId !== undefined && (edge.sourceId === focusId || edge.targetId === focusId)
          const depthAlpha = mgClamp(0.75 - depth / 1100, 0.25, 0.95)
          const wantDashed = !quiet && edge.type === 'scope'
          if (wantDashed !== dashed) {
            ctx.setLineDash(wantDashed ? [4, 5] : [])
            dashed = wantDashed
          }
          ctx.beginPath()
          ctx.strokeStyle = quiet ? (connected ? palette.accent : palette.faint) : (MG_EDGE_COLORS[edge.type] ?? palette.faint)
          ctx.lineWidth = (edge.type === 'scope' ? 1.4 : 1) * (connected ? 1.45 : 1)
          ctx.globalAlpha = quiet ? (connected ? 0.85 : focusId !== undefined ? 0.16 : 0.36) : (connected ? 0.9 : 0.48 * depthAlpha)
          ctx.moveTo(source.sx, source.sy)
          ctx.lineTo(target.sx, target.sy)
          ctx.stroke()
        }
        ctx.restore()
        projectedList.sort((a, b) => b.rz - a.rz)
        projectedRef.current = projectedList
        const sparse = visible.nodes.length <= 16
        const canMeasure = typeof ctx.measureText === 'function'
        for (const item of projectedList) {
          const { id, sx, sy, rz, radius } = item
          const visual = nodeVisuals.get(id)
          if (visual === undefined) continue
          const isSelected = selectedId === id
          const isHovered = hoveredId === id
          const isNeighbor = visible.neighborIds.has(id)
          const dimmed = quiet && focusId !== undefined && !isSelected && !isHovered && !isNeighbor
          const depthAlpha = mgClamp(0.85 - rz / 950, 0.38, 1)
          const color = quiet ? (isSelected || isHovered ? palette.accent : palette.muted) : visual.color
          ctx.save()
          ctx.globalAlpha = dimmed ? 0.32 : depthAlpha
          if (isSelected || isHovered || visual.kind !== 'memory') {
            ctx.beginPath()
            const halo = radius + (isSelected ? 5 : 3.5)
            if (visual.kind === 'space') ctx.roundRect(sx - halo, sy - halo * 0.8, halo * 2, halo * 1.6, 5)
            else ctx.arc(sx, sy, halo, 0, Math.PI * 2)
            ctx.fillStyle = color
            ctx.globalAlpha = dimmed ? 0.06 : (isSelected ? 0.16 : 0.1)
            ctx.fill()
            ctx.strokeStyle = color
            ctx.lineWidth = isSelected ? 2 : 1.25
            ctx.globalAlpha = dimmed ? 0.25 : (isSelected ? 0.95 : 0.52)
            ctx.stroke()
          }
          ctx.globalAlpha = dimmed ? 0.35 : depthAlpha
          ctx.beginPath()
          ctx.arc(sx, sy, visual.kind === 'memory' ? radius : radius * 0.5, 0, Math.PI * 2)
          ctx.fillStyle = color
          ctx.fill()
          const showLabel = isSelected || isHovered || (!quiet && (sparse || visual.kind === 'space'))
          if (showLabel) {
            ctx.font = `${isSelected || visual.kind === 'space' ? 500 : 400} 11px system-ui, -apple-system, sans-serif`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'top'
            const labelY = sy + radius + 5
            if ((isSelected || isHovered) && canMeasure) {
              const textWidth = ctx.measureText(visual.label).width
              ctx.fillStyle = palette.bg
              ctx.globalAlpha = 0.88
              ctx.beginPath()
              ctx.roundRect(sx - textWidth / 2 - 5, labelY - 2, textWidth + 10, 16, 4)
              ctx.fill()
            }
            ctx.fillStyle = isSelected || isHovered ? palette.text : palette.muted
            ctx.globalAlpha = dimmed ? 0.4 : 0.95
            ctx.fillText(visual.label, sx, labelY)
          }
          ctx.restore()
        }
      }, [hoveredId, layout, selectedId, nodeVisuals, quiet, visible])

      drawRef.current = draw
      useEffect(() => { draw() }, [draw])
      useEffect(() => {
        const canvas = canvasRef.current
        if (canvas === null || typeof ResizeObserver !== 'function') return undefined
        const observer = new ResizeObserver(() => drawRef.current())
        observer.observe(canvas)
        return () => observer.disconnect()
      }, [])
      useEffect(() => {
        const observer = new MutationObserver(() => {
          paletteRef.current = null
          drawRef.current()
        })
        observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'style'] })
        return () => observer.disconnect()
      }, [])
      useEffect(() => {
        const canvas = canvasRef.current
        if (canvas === null) return undefined
        const onWheel = (event) => {
          event.preventDefault()
          cameraRef.current = {
            ...cameraRef.current,
            distance: mgClamp(cameraRef.current.distance + event.deltaY * 0.75, 340, 1650),
          }
          drawRef.current()
        }
        canvas.addEventListener('wheel', onWheel, { passive: false })
        return () => canvas.removeEventListener('wheel', onWheel)
      }, [])

      const setCamera = (camera) => {
        cameraRef.current = camera
        drawRef.current()
      }
      const canvasCoordinates = (clientX, clientY, element) => {
        const rect = element.getBoundingClientRect()
        return { x: clientX - rect.left, y: clientY - rect.top }
      }
      const pickAt = (clientX, clientY, element) => {
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return
        const point = canvasCoordinates(clientX, clientY, element)
        const hit = mgPickProjectedNode(projectedRef.current, point.x, point.y)
        if (hit !== undefined) onSelect?.(hit.id)
        else onClearSelection?.()
      }
      const onPointerDown = (event) => {
        if (event.button !== 0 || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return
        skipNextClickRef.current = false
        dragRef.current = { pointerId: event.pointerId ?? 0, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false }
        event.currentTarget.setPointerCapture?.(event.pointerId)
        setDragging(true)
      }
      const onPointerMove = (event) => {
        const drag = dragRef.current
        const pointerId = event.pointerId ?? 0
        if (drag !== null && drag.pointerId === pointerId && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
          const dx = event.clientX - drag.lastX
          const dy = event.clientY - drag.lastY
          drag.lastX = event.clientX
          drag.lastY = event.clientY
          if (!drag.moved && Math.hypot(dx, dy) >= 5) drag.moved = true
          cameraRef.current = {
            ...cameraRef.current,
            yaw: cameraRef.current.yaw + dx * 0.0065,
            pitch: mgClamp(cameraRef.current.pitch + dy * 0.0055, -1.35, 1.35),
          }
          drawRef.current()
          return
        }
        if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return
        const point = canvasCoordinates(event.clientX, event.clientY, event.currentTarget)
        const hit = mgPickProjectedNode(projectedRef.current, point.x, point.y)
        const nextHovered = hit === undefined ? undefined : hit.id
        if (hoveredIdRef.current !== nextHovered) setHoveredId(nextHovered)
      }
      const onPointerUp = (event) => {
        const drag = dragRef.current
        if (drag === null || drag.pointerId !== (event.pointerId ?? 0)) return
        dragRef.current = null
        setDragging(false)
        event.currentTarget.releasePointerCapture?.(event.pointerId)
        skipNextClickRef.current = drag.moved
      }
      const onClick = (event) => {
        if (skipNextClickRef.current) { skipNextClickRef.current = false; return }
        pickAt(event.clientX, event.clientY, event.currentTarget)
      }
      const onKeyDown = (event) => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClearSelection?.(); return }
        if (event.key === '0' || event.key === 'r' || event.key === 'R') { event.preventDefault(); setCamera({ ...MG3D_DEFAULT_CAMERA }); return }
        const yawStep = event.key === 'ArrowLeft' ? -0.18 : event.key === 'ArrowRight' ? 0.18 : 0
        const pitchStep = event.key === 'ArrowUp' ? -0.14 : event.key === 'ArrowDown' ? 0.14 : 0
        const zoomStep = event.key === '+' || event.key === '=' ? -120 : event.key === '-' || event.key === '_' ? 120 : 0
        if (yawStep === 0 && pitchStep === 0 && zoomStep === 0) return
        event.preventDefault()
        cameraRef.current = {
          yaw: cameraRef.current.yaw + yawStep,
          pitch: mgClamp(cameraRef.current.pitch + pitchStep, -1.35, 1.35),
          distance: mgClamp(cameraRef.current.distance + zoomStep, 340, 1650),
        }
        drawRef.current()
      }
      const adjustZoom = (delta) => setCamera({ ...cameraRef.current, distance: mgClamp(cameraRef.current.distance + delta, 340, 1650) })
      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'ltm-mg-controls', role: 'toolbar', 'aria-label': t.graphOrbitAria },
          h('span', null, h('i', { 'aria-hidden': 'true' }), t.graphOrbitShort),
          onQuietChange ? h('button', { type: 'button', 'aria-pressed': quiet === true, 'data-active': quiet || undefined, onClick: () => onQuietChange(!quiet) }, t.graphQuietAction) : null,
          h('button', { type: 'button', 'aria-label': t.graphZoomInAction, title: t.graphZoomInAction, onClick: () => adjustZoom(-160) }, '+'),
          h('button', { type: 'button', 'aria-label': t.graphZoomOutAction, title: t.graphZoomOutAction, onClick: () => adjustZoom(160) }, '−'),
          h('button', { type: 'button', onClick: () => setCamera({ ...MG3D_DEFAULT_CAMERA }) }, t.graphResetView),
        ),
        h('canvas', {
          ref: canvasRef,
          className: 'ltm-mg-canvas',
          role: 'img',
          tabIndex: 0,
          'data-view': '3d',
          'data-quiet': quiet || undefined,
          'data-dragging': dragging || undefined,
          'data-hover': hoveredId !== undefined || undefined,
          'aria-label': t.graphAria3d,
          onPointerDown,
          onPointerMove,
          onPointerUp,
          onClick,
          onPointerCancel: (event) => { if (dragRef.current?.pointerId === event.pointerId) { dragRef.current = null; setDragging(false) } },
          onPointerLeave: () => { if (dragRef.current === null && hoveredIdRef.current !== undefined) setHoveredId(undefined) },
          onKeyDown,
        }),
        h(
          'label',
          { className: 'ltm-mg-picker' },
          h('span', null, t.graphSelectNode),
          h(
            'select',
            {
              'aria-label': t.graphSelectNode,
              value: selectedId ?? '',
              disabled: visible.nodes.length === 0,
              onChange: (event) => {
                const value = event.target.value
                if (value === '') { onClearSelection?.(); return }
                onSelect?.(value)
              },
            },
            h('option', { value: '' }, t.graphNoNodeSelected),
            ...pickerNodes.map((item) => h('option', { key: item.key, value: item.key }, item.label)),
          ),
        ),
      )
    }

    function KnowledgeGraph({ nodes, edges, generatedAt, selectedId, onOpen, t }) {
      const graph = useMemo(() => mgPrepareGraph(nodes, edges), [nodes, edges])
      const [selectedKey, setSelectedKey] = useState(selectedId ?? '')
      const [graphView, setGraphView] = useState(() => {
        try { return localStorage.getItem('ltm-memtree:graph-view') === '3d' ? '3d' : '2d' } catch { return '2d' }
      })
      const [quiet, setQuiet] = useState(() => {
        try { return localStorage.getItem('ltm-memtree:graph-quiet') === 'true' } catch { return false }
      })
      const [copied, setCopied] = useState(false)
      useEffect(() => { setSelectedKey(selectedId ?? '') }, [selectedId])
      useEffect(() => {
        if (selectedKey !== '' && !graph.nodes.some((node) => node.id === selectedKey)) setSelectedKey('')
      }, [graph, selectedKey])
      const selected = selectedKey === '' ? null : graph.nodes.find((node) => node.id === selectedKey) ?? null
      const changeView = (view) => {
        setGraphView(view)
        try { localStorage.setItem('ltm-memtree:graph-view', view) } catch { /* storage is optional */ }
      }
      const changeQuiet = (next) => {
        setQuiet(next)
        try { localStorage.setItem('ltm-memtree:graph-quiet', next ? 'true' : 'false') } catch { /* storage is optional */ }
      }
      const chooseNode = (id) => {
        setSelectedKey(id)
        setCopied(false)
      }
      const openNode = (id) => {
        if (id === '') return
        onOpen?.(id)
      }
      const copyPath = () => {
        if (!selected) return
        try {
          const result = navigator.clipboard?.writeText(selected.path)
          if (result && typeof result.then === 'function') {
            result.then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }).catch(() => undefined)
          }
        } catch { /* clipboard is optional */ }
      }
      const timestamp = generatedAt ? new Date(generatedAt) : null
      const updatedLabel = timestamp && Number.isFinite(timestamp.getTime())
        ? timestamp.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : ''
      const categoryLabel = selected
        ? graphCategoryLabel(selected.kind === 'space' ? 'core' : selected.category, t)
        : ''
      const graphProps = {
        graph,
        selectedId: selectedKey === '' ? undefined : selectedKey,
        onSelect: chooseNode,
        onClearSelection: () => setSelectedKey(''),
        quiet,
        onQuietChange: changeQuiet,
        onOpen: openNode,
        t,
      }
      return h(
        'div',
        { className: 'ltm-mg-layout' },
        h(
          'section',
          { className: 'ltm-mg-panel', 'aria-label': t.knowledgeGraph, 'data-quiet': quiet || undefined },
          h(
            'div',
            { className: 'ltm-mg-toolbar' },
            h('div', null, h('span', { className: 'ltm-mg-live', 'aria-hidden': 'true' }), h('span', null, t.graphSnapshot), updatedLabel ? h('small', null, updatedLabel) : null),
            h(
              'div',
              { className: 'ltm-mg-toolbar-right' },
              h(
                'div',
                { className: 'ltm-mg-legend', 'aria-hidden': 'true' },
                h('span', { 'data-edge': 'scope' }, t.graphLegendScope),
                h('span', { 'data-edge': 'temporal' }, t.graphLegendTemporal),
                h('span', { 'data-edge': 'semantic' }, t.graphLegendSemantic),
              ),
              h(
                'div',
                { className: 'ltm-mg-mode-toggle', 'data-view': graphView, role: 'group', 'aria-label': t.graphViewAria },
                h('button', { type: 'button', 'aria-pressed': graphView === '2d', 'data-active': graphView === '2d' || undefined, onClick: () => changeView('2d') }, t.graphView2d),
                h('button', { type: 'button', 'aria-pressed': graphView === '3d', 'data-active': graphView === '3d' || undefined, onClick: () => changeView('3d') }, t.graphView3d),
              ),
            ),
          ),
          h(
            'div',
            { className: 'ltm-mg-viewport' },
            graphView === '3d'
              ? h(MemoryGraph3D, graphProps)
              : h(MemoryGraph2D, graphProps),
          ),
          h(
            'div',
            { className: 'ltm-mg-footer' },
            h('span', null, `${graph.nodes.length} ${t.nodes} · ${graph.edges.length} ${t.edges}`),
            h('span', null, t.graphFooterHint),
          ),
        ),
        h(
          'aside',
          { className: 'ltm-mg-inspector', 'data-empty': selected === null || undefined },
          selected === null
            ? h(
                'div',
                { className: 'ltm-mg-inspector-empty' },
                h('span', { 'aria-hidden': 'true' }, '◇'),
                h('h3', null, t.graphSelectNode),
                h('p', null, t.graphSelectNodeText),
              )
            : [
                h(
                  'div',
                  { key: 'head', className: 'ltm-mg-inspector-head' },
                  h('span', null, t.graphNodeDetail),
                  h('button', { type: 'button', 'aria-label': t.close, onClick: () => setSelectedKey('') }, '×'),
                ),
                h(
                  'div',
                  { key: 'chips', className: 'ltm-mg-inspector-chips' },
                  h('span', { className: 'ltm-mg-chip' }, categoryLabel),
                  selected.group ? h('span', { className: 'ltm-mg-chip muted' }, selected.group) : null,
                ),
                h('h3', { key: 'title', className: 'ltm-mg-inspector-title' }, selected.content),
                selected.description ? h('p', { key: 'desc', className: 'ltm-mg-inspector-desc' }, selected.description) : null,
                h(
                  'dl',
                  { key: 'meta', className: 'ltm-mg-inspector-meta' },
                  h('div', null, h('dt', null, t.graphPath), h('dd', null, h('code', null, selected.path))),
                  h('div', null, h('dt', null, t.graphCategory), h('dd', null, categoryLabel)),
                  h('div', null, h('dt', null, t.graphLinkCount), h('dd', null, String((selected.importance ?? 0)))),
                ),
                h(
                  'div',
                  { key: 'actions', className: 'ltm-mg-inspector-actions' },
                  h('button', { type: 'button', className: 'ltm-button primary', onClick: () => openNode(selected.path) }, t.graphOpenFile),
                  h('button', { type: 'button', className: 'ltm-button', onClick: copyPath }, copied ? t.graphCopied : t.graphCopyPath),
                ),
              ],
        ),
      )
    }

    function Panel() {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      const [tab, setTab] = useState('overview')
      const [selected, setSelected] = useState('')
      const [preview, setPreview] = useState('')
      const [query, setQuery] = useState('')
      const [searching, setSearching] = useState(false)
      const [searchResult, setSearchResult] = useState(null)
      const [notice, setNotice] = useState('')
      const [presetRows, setPresetRows] = useState([])
      const [preset, setPreset] = useState('')
      const [settingsData, setSettingsData] = useState(null)
      const [settingsFile, setSettingsFile] = useState('')
      const [saving, setSaving] = useState(false)
      const [savedNote, setSavedNote] = useState('')
      const [secretDraft, setSecretDraft] = useState({})
      const [modelChoices, setModelChoices] = useState(null)
      const [customEndpoint, setCustomEndpoint] = useState(false)
      const [workspaceBusy, setWorkspaceBusy] = useState('')
      const [dirty, setDirty] = useState(false)
      const [dreaming, setDreaming] = useState(false)
      const [reviewBusy, setReviewBusy] = useState('')
      const [reviewResult, setReviewResult] = useState(null)
      const [coreAdmin, setCoreAdmin] = useState(null)
      const [coreAdminError, setCoreAdminError] = useState('')
      const [coreAdminNotice, setCoreAdminNotice] = useState('')
      const [coreBusy, setCoreBusy] = useState('')
      const [coreDraft, setCoreDraft] = useState({ id: '', text: '' })
      const [fileFilter, setFileFilter] = useState('')
      const [collapsedGroups, setCollapsedGroups] = useState({})
      const mounted = useRef(true)
      const tabRefs = useRef({})

      useEffect(() => () => {
        mounted.current = false
      }, [])

      const loadWorkspaces = useCallback(async () => {
        try {
          const value = await api('presets')
          if (mounted.current) {
            setPresetRows(value.rows ?? [])
            setPreset((current) => {
              if (current.length > 0 && (value.rows ?? []).some((row) => row.id === current)) return current
              const preferred = value.rows?.find((row) => row.enabled && row.hasMemory)?.id
                ?? value.rows?.find((row) => row.hasMemory)?.id
                ?? value.current
                ?? value.rows?.[0]?.id
                ?? ''
              return preferred
            })
          }
        } catch {
          /* the overview still renders without the switch list */
        }
      }, [])

      const loadSettings = useCallback(async () => {
        try {
          const value = await api('settings')
          if (!mounted.current) return
          setSettingsData(value)
          setSettingsFile(value.overridesFile ?? '')
          setDirty(false)
          const storedDream = value?.dream ?? {}
          setCustomEndpoint(typeof storedDream.baseURL === 'string' && storedDream.baseURL.trim().length > 0)
          try {
            // A missing model list must not take the whole settings tab down:
            // the picker keeps the "default model" entry.
            const choices = await api('models')
            if (mounted.current) setModelChoices(choices)
          } catch {
            if (mounted.current) setModelChoices(null)
          }
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        }
      }, [])

      const refresh = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          const value = await api('overview', { preset })
          if (!mounted.current) return
          setData(value)
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (mounted.current) setLoading(false)
        }
      }, [preset])

      useEffect(() => {
        refresh()
        loadWorkspaces()
        loadSettings()
      }, [refresh, loadWorkspaces, loadSettings])

      const toggleWorkspace = useCallback(async (presetId, enabled) => {
        setWorkspaceBusy(presetId)
        try {
          await api('setPreset', { preset: presetId, enabled })
          await loadWorkspaces()
          const overview = await api('overview', { preset: preset || presetId })
          if (mounted.current) setData(overview)
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (mounted.current) setWorkspaceBusy('')
        }
      }, [loadWorkspaces, preset])

      const changeWorkspaceAlias = useCallback(async (presetId, target) => {
        setWorkspaceBusy(presetId)
        setError('')
        try {
          await api('setPresetAlias', { preset: presetId, target })
          await loadWorkspaces()
          const overview = await api('overview', { preset: preset || presetId })
          if (mounted.current) setData(overview)
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (mounted.current) setWorkspaceBusy('')
        }
      }, [loadWorkspaces, preset])

      const changePreset = useCallback((next) => {
        setPreset(next)
        setSelected('')
        setPreview('')
        setSearchResult(null)
        setReviewResult(null)
        setNotice('')
        setError('')
        setData(null)
        setLoading(true)
        api('overview', { preset: next })
          .then((value) => { if (mounted.current) { setData(value); setLoading(false) } })
          .catch((cause) => { if (mounted.current) { setError(cause instanceof Error ? cause.message : String(cause)); setLoading(false) } })
      }, [])

      const openFile = useCallback(async (relPath) => {
        setSelected(relPath)
        setPreview(TEXT.loading)
        try {
          const value = await api('file', { path: relPath, preset })
          if (mounted.current) setPreview(value.text)
        } catch (cause) {
          if (mounted.current) setPreview(`${TEXT.loadFailed}: ${cause instanceof Error ? cause.message : String(cause)}`)
        }
      }, [preset])

      const runSearch = useCallback(async () => {
        const text = query.trim()
        if (text.length === 0) return
        setSearching(true)
        setSearchResult(null)
        setError('')
        try {
          const value = await api('search', { query: text, preset })
          if (mounted.current) setSearchResult(value)
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (mounted.current) setSearching(false)
        }
      }, [query, preset])

      const runReview = useCallback(async (dryRun) => {
        setReviewBusy(dryRun ? 'preview' : 'apply')
        setError('')
        try {
          const value = await api('reviewCore', { preset, dryRun, force: true })
          if (!mounted.current) return
          setReviewResult({ value, dryRun })
          if (!dryRun) await refresh()
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (mounted.current) setReviewBusy('')
        }
      }, [preset, refresh])

      const runDream = useCallback(async (dryRun) => {
        setDreaming(true)
        setNotice(dryRun ? TEXT.dreaming : TEXT.consolidating)
        try {
          const value = await api('dream', { dryRun, preset })
          if (!mounted.current) return
          setNotice(`${dryRun ? TEXT.dreamPreviewDone : TEXT.dreamDone}:\n${value.summary}`)
          if (!dryRun) await refresh()
        } catch (cause) {
          if (mounted.current) setNotice(`${TEXT.loadFailed}: ${cause instanceof Error ? cause.message : String(cause)}`)
        } finally {
          if (mounted.current) setDreaming(false)
        }
      }, [preset, refresh])

      const loadCore = useCallback(async () => {
        setCoreAdminError('')
        try {
          const value = await api('coreList', { preset })
          if (mounted.current) setCoreAdmin(value)
        } catch (cause) {
          if (mounted.current) setCoreAdminError(cause instanceof Error ? cause.message : String(cause))
        }
      }, [preset])

      const runCoreAction = useCallback(async (action, entry, content) => {
        if (entry?.protected && typeof window !== 'undefined' && typeof window.confirm === 'function') {
          const ok = window.confirm(`${TEXT.coreProtected}: ${action} ${entry.id}?`)
          if (!ok) return
        }
        setCoreBusy(`${action}:${entry?.id ?? ''}`)
        setCoreAdminError('')
        setCoreAdminNotice('')
        try {
          const body = { preset, action, entryId: entry?.id }
          if (action === 'update') body.content = content
          if (action === 'retire') body.reason = 'retire via panel'
          const value = await api('coreAction', body)
          if (!mounted.current) return
          setCoreAdminNotice(value?.summary ?? '')
          setCoreDraft({ id: '', text: '' })
          await loadCore()
          await refresh()
        } catch (cause) {
          if (mounted.current) setCoreAdminError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (mounted.current) setCoreBusy('')
        }
      }, [preset, loadCore, refresh])

      useEffect(() => {
        if (tab === 'core') void loadCore()
      }, [tab, preset, loadCore])

      const settingGroups = useMemo(() => {
        const embeddings = settingsData?.embeddings ?? {}
        const dream = settingsData?.dream ?? {}
        const rhythm = settingsData?.rhythm ?? {}
        const creds = settingsData?.credentials ?? {}
        const secretField = (group) => ({
          name: 'secret',
          label: TEXT.fieldSecret,
          type: 'secret',
          value: secretDraft[group] ?? '',
          configured: creds[group]?.configured === true,
          placeholder: creds[group]?.configured ? '***' : TEXT.fieldSecretEmpty,
        })
        return [
          {
            key: 'embeddings',
            title: TEXT.settingsEmbeddings,
            description: TEXT.settingsEmbeddingsHint,
            fields: [
              { name: 'enabled', label: TEXT.fieldEnabled, type: 'boolean', value: embeddings.enabled === true },
              { name: 'baseURL', label: TEXT.fieldBaseURL, value: embeddings.baseURL ?? '', placeholder: 'https://api.example.com/v1' },
              { name: 'model', label: TEXT.fieldModel, value: embeddings.model ?? '', placeholder: 'text-embedding-v4' },
              secretField('embeddings'),
            ],
          },
          {
            key: 'dream',
            title: TEXT.settingsDream,
            description: TEXT.settingsDreamHint,
            fields: (() => {
              const defaultRoute = modelChoices?.default
              const defaultLabel = defaultRoute === undefined ? '' : `${defaultRoute.provider} / ${defaultRoute.model}`
              const options = [
                {
                  value: '',
                  label: defaultLabel.length > 0 ? `${TEXT.fieldDreamModelDefault}（${defaultLabel}）` : TEXT.fieldDreamModelDefault,
                },
                ...(Array.isArray(modelChoices?.providers) ? modelChoices.providers : []).flatMap((provider) =>
                  (Array.isArray(provider.models) ? provider.models : []).map((model) => ({
                    value: `${provider.id}/${model.id}`,
                    label: `${model.name} · ${provider.name}`,
                  })),
                ),
              ]
              const routeField = customEndpoint ? [] : [{
                name: 'route',
                type: 'select',
                label: TEXT.fieldModel,
                value: routeValueOf(dream),
                options,
                hint: TEXT.fieldDreamModelHint,
              }]
              const customFields = customEndpoint ? [
                { name: 'baseURL', label: TEXT.fieldBaseURL, value: dream.baseURL ?? '', placeholder: 'https://api.example.com/v1' },
                { name: 'model', label: TEXT.fieldCustomModel, value: dream.model ?? '', placeholder: 'qwen3.7-flash' },
                secretField('dream'),
              ] : []
              return [
                ...routeField,
                { name: 'customEndpoint', type: 'boolean', label: TEXT.fieldCustomEndpoint, hint: TEXT.fieldCustomEndpointHint, value: customEndpoint },
                ...customFields,
                { name: 'maxTokens', label: TEXT.fieldMaxTokens, value: dream.maxTokens ?? '' },
                { name: 'timeoutMs', label: TEXT.fieldTimeout, value: dream.timeoutMs ?? '', hint: TEXT.fieldTimeoutHint },
              ]
            })(),
          },
          {
            key: 'rhythm',
            title: TEXT.settingsRhythm,
            description: TEXT.settingsRhythmHint,
            fields: [
              { name: 'dreamEnabled', label: TEXT.fieldDreamEnabled, type: 'boolean', value: rhythm.autoDream?.enabled !== false },
              { name: 'autoRun', label: TEXT.fieldAutoRun, type: 'boolean', value: rhythm.autoDream?.autoRun === true },
              { name: 'dailyAt', label: TEXT.fieldDailyAt, value: rhythm.autoDream?.dailyAt ?? '', placeholder: '23:00', hint: TEXT.fieldDailyAtHint },
              { name: 'intervalMinutes', label: TEXT.fieldInterval, value: rhythm.autoDream?.intervalMinutes ?? '', hint: TEXT.fieldIntervalHint },
            ],
          },
        ]
      }, [settingsData, secretDraft, modelChoices, customEndpoint])

      const updateSetting = useCallback((group, name, value) => {
        setSavedNote('')
        setDirty(true)
        if (name === 'secret') {
          setSecretDraft((current) => ({ ...current, [group]: value }))
          return
        }
        if (group === 'dream' && name === 'customEndpoint') {
          setCustomEndpoint(value === true)
          setSettingsData((current) => {
            const dream = (current ?? {}).dream ?? {}
            // Either way the stored route must stop pointing at the other kind
            // of model; the output settings below are preserved.
            return {
              ...(current ?? {}),
              dream: {
                ...dream,
                provider: '',
                model: '',
                baseURL: value === true && typeof dream.baseURL === 'string' ? dream.baseURL : '',
              },
            }
          })
          return
        }
        if (group === 'dream' && name === 'route') {
          const route = parseRouteValue(value)
          setSettingsData((current) => ({
            ...(current ?? {}),
            dream: { ...((current ?? {}).dream ?? {}), provider: route.provider, model: route.model, baseURL: '' },
          }))
          return
        }
        if (group === 'rhythm') {
          setSettingsData((current) => {
            const rhythm = current?.rhythm ?? {}
            const autoDream = { ...(rhythm.autoDream ?? {}) }
            if (name === 'dreamEnabled') autoDream.enabled = value
            else if (name === 'autoRun') autoDream.autoRun = value
            else if (name === 'dailyAt') autoDream.dailyAt = value
            else if (name === 'intervalMinutes') autoDream.intervalMinutes = value
            return { ...(current ?? {}), rhythm: { autoDream } }
          })
          return
        }
        setSettingsData((current) => ({
          ...(current ?? {}),
          [group]: { ...((current ?? {})[group] ?? {}), [name]: value },
        }))
      }, [])

      const resetSettings = useCallback(() => {
        setSecretDraft({})
        setSavedNote('')
        loadSettings()
      }, [loadSettings])

      const saveSettings = useCallback(async () => {
        setSaving(true)
        setError('')
        try {
          for (const group of ['embeddings', 'memory', 'dream']) {
            const secret = (secretDraft[group] ?? '').trim()
            if (secret.length === 0) continue
            await api('setCredential', { group, value: secret })
          }
          const dreamStored = settingsData?.dream ?? {}
          const dreamProvider = String(dreamStored.provider ?? '').trim()
          const dreamModelId = String(dreamStored.model ?? '').trim()
          const dreamBaseURL = customEndpoint ? String(dreamStored.baseURL ?? '').trim() : ''
          const payload = {
            embeddings: settingsData?.embeddings ?? {},
            dream: {
              // The route label is what lets an override say "use the Agent
              // default" even when the profile configured a shared endpoint.
              route: dreamBaseURL.length > 0 ? 'custom' : (dreamProvider.length > 0 && dreamModelId.length > 0 ? 'host' : 'default'),
              provider: dreamBaseURL.length > 0 ? '' : dreamProvider,
              model: dreamModelId,
              baseURL: dreamBaseURL,
              maxTokens: dreamStored.maxTokens,
              timeoutMs: dreamStored.timeoutMs,
            },
            rhythm: {
              autoDream: {
                enabled: settingsData?.rhythm?.autoDream?.enabled !== false,
                autoRun: settingsData?.rhythm?.autoDream?.autoRun === true,
                dailyAt: settingsData?.rhythm?.autoDream?.dailyAt ?? '',
                intervalMinutes: settingsData?.rhythm?.autoDream?.intervalMinutes,
              },
            },
          }
          const value = await api('saveSettings', payload)
          if (!mounted.current) return
          setSettingsData(value)
          setSettingsFile(value.overridesFile ?? '')
          setSecretDraft({})
          setSavedNote(TEXT.saved)
          setDirty(false)
          const overview = await api('overview', { preset })
          if (mounted.current) setData(overview)
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (mounted.current) setSaving(false)
        }
      }, [settingsData, secretDraft, customEndpoint, preset])

      const grouped = useMemo(() => {
        const map = new Map()
        for (const item of data?.items ?? []) {
          const list = map.get(item.group) ?? []
          list.push(item)
          map.set(item.group, list)
        }
        return GROUP_ORDER.filter((group) => map.has(group)).map((group) => [group, map.get(group)])
      }, [data])

      const graphLayout = useMemo(() => {
        const nodes = data?.graph?.nodes ?? []
        const edges = data?.graph?.edges ?? []
        if (nodes.length === 0) return { nodes: [], edges: [], width: 0, height: 0 }
        const width = 640
        const height = 300
        const cx = width / 2
        const cy = height / 2
        const radius = Math.min(width, height) / 2 - 46
        const positioned = nodes.map((node, index) => {
          const angle = (index / nodes.length) * Math.PI * 2 - Math.PI / 2
          return { ...node, x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }
        })
        const byId = new Map(positioned.map((node) => [node.id, node]))
        const lines = edges
          .map((edge) => ({ from: byId.get(edge.from), to: byId.get(edge.to) }))
          .filter((edge) => edge.from !== undefined && edge.to !== undefined)
        return { nodes: positioned, edges: lines, width, height }
      }, [data])

      const items = data?.items ?? []
      const core = useMemo(() => normalizeCore(data), [data])
      const stats = data
        ? {
            daily: (data.counts?.['daily-index'] ?? 0) + (data.counts?.['daily-note'] ?? 0),
            digest: data.counts?.digest ?? 0,
          }
        : { daily: 0, digest: 0 }
      const coreFile = (data?.memoryMd ?? '').length > 0
        ? { relPath: 'MEMORY.md', group: 'core', name: 'MEMORY.md', description: '' }
        : items.find((item) => item.relPath === 'MEMORY.md')
      const currentMode = presetRows.find((row) => row.id === preset)
      const journalFiles = items.filter((item) => item.relPath.startsWith('memory/'))
      const knowledgeFiles = items.filter((item) => item.relPath.startsWith('digest/'))
      const filterText = fileFilter.trim().toLowerCase()
      const visibleFiles = (files) => (filterText.length === 0
        ? files
        : files.filter((item) => `${item.name} ${item.relPath} ${item.description ?? ''}`.toLowerCase().includes(filterText)))
      const dreamRouteInfo = data?.models?.dream ?? {}
      const dreamModel = dreamRouteInfo.source === 'direct'
        ? `${dreamRouteInfo.model}（${TEXT.routeCustom}）`
        : dreamRouteInfo.source === 'host-provider'
          ? `${dreamRouteInfo.provider ? `${dreamRouteInfo.provider} / ` : ''}${dreamRouteInfo.model}（${TEXT.routeHost}）`
          : TEXT.routeDefault
      const graphNodes = (data?.graph?.nodes ?? []).length
      const graphEdges = (data?.graph?.edges ?? []).length
      const knowledgeGraph = useMemo(() => {
        const byId = new Map((data?.items ?? []).map((item) => [item.relPath, item]))
        return {
          nodes: (data?.graph?.nodes ?? []).map((node) => ({
            ...node,
            description: byId.get(node.id)?.description ?? '',
          })),
          edges: data?.graph?.edges ?? [],
          generatedAt: data?.graph?.generatedAt ?? null,
        }
      }, [data])
      const nameOf = new Map((data?.graph?.nodes ?? []).map((node) => [node.id, node.name]))
      const relationsOf = (relPath) => {
        const all = data?.graph?.edges ?? []
        return {
          outbound: all.filter((edge) => edge.from === relPath).map((edge) => ({ id: edge.to, name: nameOf.get(edge.to) ?? edge.to })),
          inbound: all.filter((edge) => edge.to === relPath).map((edge) => ({ id: edge.from, name: nameOf.get(edge.from) ?? edge.from })),
        }
      }
      const relationChips = (list, keyPrefix) => (list.length === 0
        ? [h('em', { key: `${keyPrefix}-none`, className: 'ltm-relation-empty' }, TEXT.noRelations)]
        : list.map((link) =>
            h(
              'button',
              {
                key: `${keyPrefix}-${link.id}`,
                type: 'button',
                className: 'ltm-relation',
                title: link.id,
                onClick: () => openFile(link.id),
              },
              link.name,
            ),
          ))

      const CATEGORY_LABELS = {
        personal: ZH ? '个人' : 'Personal',
        procedure: ZH ? '流程' : 'Procedure',
        wiki: ZH ? '知识' : 'Wiki',
      }
      const groupKeyOf = (kind, item) => {
        const parts = item.relPath.split('/')
        if (kind === 'knowledge') return parts[1] ?? 'other'
        if (parts.length >= 3) return parts[1]
        return parts[1]?.replace(/\.md$/i, '') ?? 'other'
      }
      const groupLabelOf = (kind, key) => {
        if (kind === 'knowledge') return CATEGORY_LABELS[key] ?? key
        return key
      }
      const groupFiles = (kind, files) => {
        const map = new Map()
        for (const item of files) {
          const key = groupKeyOf(kind, item)
          const list = map.get(key) ?? []
          list.push(item)
          map.set(key, list)
        }
        return [...map.entries()]
          .sort((left, right) => right[0].localeCompare(left[0]))
          .map(([key, list]) => ({
            key,
            label: groupLabelOf(kind, key),
            files: list.sort((left, right) => left.relPath.localeCompare(right.relPath)),
          }))
      }
      const isGroupOpen = (key) => collapsedGroups[key] !== true
      const toggleGroup = (key) => setCollapsedGroups((current) => ({ ...current, [key]: current[key] !== true }))

      /* ---------- overview ---------- */

      const coreCard = !data ? null : h(
        'section',
        { className: `ltm-core level-${core.level}`, 'aria-labelledby': 'ltm-core-title' },
        h(
          'div',
          { className: 'ltm-core-head' },
          h(
            'div',
            null,
            h('div', { className: 'ltm-core-title' }, h('h3', { id: 'ltm-core-title' }, TEXT.coreTitle), h('code', null, 'MEMORY.md')),
            h('p', { className: 'ltm-core-desc' }, TEXT.coreSubtitle),
          ),
          h(
            'div',
            { className: 'ltm-core-actions' },
            badge(core.level === 'ok' ? 'ok' : core.level === 'warn' ? 'warn' : core.level === 'full' ? 'bad' : 'neutral',
              core.level === 'off' ? TEXT.coreLevelOff : core.limit > 0 ? `${core.level === 'ok' ? TEXT.coreLevelOk : core.level === 'warn' ? TEXT.coreLevelWarn : TEXT.coreLevelFull} · ${Math.round(core.ratio * 100)}%` : TEXT.coreLevelOff),
            badge(core.limit > 0 ? 'neutral' : 'neutral', core.limit > 0 ? TEXT.coreInjectionOn : TEXT.coreInjectionOff),
            h(
              'button',
              {
                type: 'button',
                className: 'ltm-button primary',
                onClick: () => runReview(true),
                disabled: reviewBusy !== '',
                'aria-busy': reviewBusy !== '' ? 'true' : 'false',
              },
              reviewBusy === 'preview' ? TEXT.coreReviewPreviewing : TEXT.coreReviewButton,
            ),
          ),
        ),
        h(
          'div',
          { className: 'ltm-core-meter' },
          h(
            'div',
            { className: 'ltm-meter-head' },
            h(
              'strong',
              { className: 'ltm-meter-value' },
              formatBytes(core.bytes),
              ' ',
              h('span', null, core.limit > 0 ? `/ ${formatBytes(core.limit)}` : TEXT.vectorsOff),
            ),
            h('span', { className: 'ltm-meter-pct' }, core.limit > 0 ? `${Math.round(core.ratio * 100)}%` : '—'),
          ),
          core.limit > 0
            ? h(
                'div',
                {
                  className: 'ltm-meter',
                  role: 'meter',
                  'aria-valuemin': 0,
                  'aria-valuemax': core.limit,
                  'aria-valuenow': Math.min(core.bytes, core.limit),
                  'aria-label': `${TEXT.coreTitle} ${formatBytes(core.bytes)} / ${formatBytes(core.limit)}`,
                },
                h('span', { className: 'ltm-meter-fill', style: { width: `${Math.min(100, Math.round(core.ratio * 100))}%` } }),
                h('span', { className: 'ltm-meter-ticks' }),
              )
            : h('div', { className: 'ltm-meter', 'aria-hidden': 'true' }, h('span', { className: 'ltm-meter-ticks' })),
          h(
            'dl',
            { className: 'ltm-core-facts' },
            h('div', null, h('dt', null, TEXT.coreEntries), h('dd', null, `${core.entries} ${TEXT.coreEntriesUnit}`)),
            h('div', null, h('dt', null, TEXT.coreSectionsUnit), h('dd', null, String(core.sections.length))),
            h('div', null, h('dt', null, TEXT.coreRemaining), h('dd', null, core.limit > 0 ? formatBytes(core.remaining) : '—')),
            h('div', null, h('dt', null, TEXT.coreLastReview), h('dd', { title: formatTime(core.lastReviewAt) }, formatTime(core.lastReviewAt))),
          ),
        ),
        core.pressure !== null
          ? h(
              'div',
              { className: 'ltm-pressure', role: 'status' },
              h('strong', null, TEXT.corePressureTitle),
              h('span', null, `${TEXT.pressureScopeTotal} · ${TEXT.corePressureOver} ${formatBytes(core.pressure.overByBytes ?? 0)}`),
              typeof core.pressure.since === 'string' || typeof core.pressure.since === 'number'
                ? h('span', null, `${TEXT.corePressureSince} ${formatTime(core.pressure.since)}`)
                : null,
              typeof core.pressure.thresholdBytes === 'number'
                ? h('span', null, `${TEXT.corePressureThreshold} ${formatBytes(core.pressure.thresholdBytes)}`)
                : null,
            )
          : null,
        h(
          'div',
          { className: 'ltm-core-sections' },
          h('h4', null, TEXT.coreSectionsTitle),
          core.sections.length === 0
            ? h('p', { className: 'ltm-muted', style: { marginTop: '4px' } }, TEXT.coreSectionsEmpty)
            : h(
                'ul',
                { className: 'ltm-section-list' },
                ...core.sections.map((section) =>
                  h(
                    'li',
                    { key: section.key, className: 'ltm-section-item' },
                    h(
                      'div',
                      { className: 'ltm-section-main' },
                      h('strong', null, sectionLabel(section)),
                      section.kind.length > 0 ? h('span', { className: 'ltm-section-kind' }, section.kind) : null,
                    ),
                    h(
                      'div',
                      { className: 'ltm-section-nums' },
                      h('span', null, `${section.entries} ${TEXT.coreEntriesUnit}`),
                      h('span', { className: 'ltm-mono' }, formatBytes(section.bytes)),
                    ),
                  ),
                ),
              ),
        ),
        reviewResult !== null ? (() => {
          const value = reviewResult.value ?? {}
          const applied = Array.isArray(value.applied) ? value.applied : []
          const skipped = Array.isArray(value.skipped) ? value.skipped : []
          const candidates = Array.isArray(value.candidates) ? value.candidates : []
          const changes = applied.filter((item) => item && typeof item.action === 'string' && item.action.toUpperCase() !== 'KEEP')
          const dryRun = reviewResult.dryRun === true
          return h(
            'div',
            { className: 'ltm-review-result', role: 'status', 'aria-live': 'polite' },
            h(
              'div',
              { className: 'ltm-review-head' },
              h('h4', null, TEXT.coreReviewResultTitle),
              badge(dryRun ? 'warn' : 'ok', dryRun ? TEXT.coreReviewDryRunBadge : TEXT.coreReviewAppliedBadge),
            ),
            h('p', { className: 'ltm-review-note' }, dryRun ? TEXT.coreReviewPreviewNote : TEXT.coreReviewAppliedNote),
            value.summary ? h('pre', { className: 'ltm-review-summary' }, String(value.summary)) : null,
            h(
              'div',
              { className: 'ltm-review-counts' },
              h('span', null, `${TEXT.coreReviewCandidateCount} ${candidates.length}`),
              h('span', null, `${TEXT.coreReviewActionCount} ${applied.length}`),
              h('span', null, `${TEXT.coreReviewSkippedCount} ${skipped.length}`),
            ),
            applied.length > 0
              ? h(
                  'ul',
                  { className: 'ltm-review-list' },
                  ...applied.map((item, index) =>
                    h(
                      'li',
                      { key: `applied-${index}` },
                      h('span', { className: 'ltm-chip' }, ACTION_LABELS[String(item.action ?? '').toUpperCase()] ?? String(item.action ?? '')),
                      h('span', null, [item.id, item.reason].filter((part) => typeof part === 'string' && part.length > 0).join(' · ') || '—'),
                    ),
                  ),
                )
              : null,
            skipped.length > 0
              ? h(
                  'ul',
                  { className: 'ltm-review-list' },
                  ...skipped.slice(0, 8).map((item, index) =>
                    h(
                      'li',
                      { key: `skipped-${index}` },
                      h('span', { className: 'ltm-chip muted' }, String(item.kind ?? TEXT.coreReviewSkippedCount)),
                      h('span', null, [item.id, item.detail].filter((part) => typeof part === 'string' && part.length > 0).join(' · ') || '—'),
                    ),
                  ),
                )
              : null,
            dryRun && changes.length > 0
              ? h(
                  'div',
                  { className: 'ltm-review-apply' },
                  h(
                    'button',
                    { type: 'button', className: 'ltm-button primary', onClick: () => runReview(false), disabled: reviewBusy !== '' },
                    reviewBusy === 'apply' ? TEXT.coreReviewApplying : TEXT.coreReviewApply,
                  ),
                )
              : null,
          )
        })() : null,
        h('p', { className: 'ltm-card-foot' }, TEXT.coreReviewHint),
      )

      const statsStrip = !data ? null : h(
        'dl',
        { className: 'ltm-stats' },
        h('div', { className: 'ltm-stat' }, h('dt', null, TEXT.statJournal), h('dd', null, String(journalFiles.length), h('small', null, TEXT.statJournalHint))),
        h('div', { className: 'ltm-stat' }, h('dt', null, TEXT.statKnowledge), h('dd', null, String(knowledgeFiles.length), h('small', null, TEXT.statKnowledgeHint))),
        h('div', { className: 'ltm-stat' }, h('dt', null, TEXT.statChunks), h('dd', null, String(data.chunks ?? 0), h('small', null, TEXT.statChunksHint))),
        h('div', { className: 'ltm-stat' }, h('dt', null, TEXT.statVectors), h('dd', null, data.embeddings?.ready === true ? TEXT.vectorsReady : TEXT.vectorsOff, h('small', null, data.embeddings?.ready === true ? (data.embeddings.model || '—') : TEXT.statVectorsHint))),
      )

      const maintenanceGrid = !data ? null : h(
        'div',
        { className: 'ltm-grid-2' },
        h(
          'section',
          { className: 'ltm-card', 'aria-labelledby': 'ltm-capture-title' },
          h(
            'div',
            { className: 'ltm-card-head' },
            h('div', null, h('h3', { id: 'ltm-capture-title', className: 'ltm-card-title' }, TEXT.captureTitle), h('p', { className: 'ltm-card-desc' }, TEXT.captureDescription)),
            badge('neutral', `${journalFiles.length} ${TEXT.fileCount}`),
          ),
          flow([
            flowStep(1, TEXT.captureStep1, 'c1'),
            flowStep(2, TEXT.captureStep2, 'c2'),
            flowStep(3, TEXT.captureStep3, 'c3'),
          ]),
          h('p', { className: 'ltm-card-foot' }, TEXT.captureFootnote),
        ),
        h(
          'section',
          { className: 'ltm-card', 'aria-labelledby': 'ltm-consolidation-title' },
          h(
            'div',
            { className: 'ltm-card-head' },
            h('div', null, h('h3', { id: 'ltm-consolidation-title', className: 'ltm-card-title' }, TEXT.consolidationTitle), h('p', { className: 'ltm-card-desc' }, TEXT.consolidationDescription)),
            badge('neutral', `${TEXT.lastDream} ${formatTime(data.lastDreamAt ?? 0)}`),
          ),
          flow([
            flowStep(1, TEXT.consolidationStep1, 'd1'),
            flowStep(2, TEXT.consolidationStep2, 'd2'),
            flowStep(3, TEXT.consolidationStep3, 'd3'),
          ]),
          h('p', { className: 'ltm-card-foot' }, TEXT.consolidationFootnote),
          h(
            'div',
            { className: 'ltm-card-actions' },
            h('button', { type: 'button', className: 'ltm-button', onClick: () => runDream(true), disabled: dreaming }, TEXT.consolidatePreview),
            h('button', { type: 'button', className: 'ltm-button primary', onClick: () => runDream(false), disabled: dreaming }, dreaming ? TEXT.consolidating : TEXT.consolidateRun),
          ),
        ),
      )

      const componentCards = [
        {
          key: 'files',
          title: TEXT.componentFiles,
          subtitle: 'MEMORY.md · memory/ · digest/',
          tone: items.length > 0 ? 'ok' : 'neutral',
          state: items.length > 0 ? TEXT.healthOk : TEXT.healthBad,
          rows: [
            [TEXT.files, String(items.length)],
            [TEXT.digest, String(stats.digest)],
            [TEXT['daily-note'] ?? TEXT.journal, String(stats.daily)],
            [TEXT.core, coreFile ? '1' : '0'],
          ],
        },
        {
          key: 'keyword',
          title: TEXT.componentKeyword,
          subtitle: 'BM25 · k1=1.5 · b=0.75',
          tone: (data?.chunks ?? 0) > 0 ? 'ok' : 'neutral',
          state: (data?.chunks ?? 0) > 0 ? TEXT.healthOk : TEXT.healthBad,
          rows: [
            [TEXT.index, String(data?.chunks ?? 0)],
            [TEXT['daily-note'] ?? TEXT.journal, String(stats.daily)],
          ],
        },
        {
          key: 'vector',
          title: TEXT.componentVector,
          subtitle: data?.embeddings?.ready === true ? (data?.embeddings?.baseURL || data?.embeddings?.model || '') : TEXT.vectorsOff,
          tone: data?.embeddings?.ready === true ? 'ok' : 'neutral',
          state: data?.embeddings?.ready === true ? TEXT.vectorsReady : TEXT.vectorsOff,
          rows: [
            [TEXT.fieldModel, data?.embeddings?.model || '—'],
            [TEXT.vectors, data?.embeddings?.ready === true ? TEXT.vectorsReady : TEXT.vectorsOff],
          ],
        },
        {
          key: 'graph',
          title: TEXT.componentGraph,
          subtitle: 'wikilink · 1-hop expansion',
          tone: graphNodes > 0 ? 'ok' : 'neutral',
          state: graphNodes > 0 ? TEXT.healthOk : TEXT.vectorsOff,
          rows: [
            [TEXT.nodes, String(graphNodes)],
            [TEXT.edges, String(graphEdges)],
          ],
        },
      ]
      const componentsGrid = h(
        'div',
        { className: 'ltm-components' },
        ...componentCards.map((card) =>
          h(
            'article',
            { key: card.key, className: 'ltm-component' },
            h(
              'header',
              null,
              h('div', null, h('strong', null, card.title), h('small', null, card.subtitle)),
              badge(card.tone, card.state),
            ),
            h(
              'dl',
              null,
              ...card.rows.map(([label, value], index) =>
                h('div', { key: `${card.key}:${index}` }, h('dt', null, label), h('dd', { title: String(value) }, String(value))),
              ),
            ),
          ),
        ),
      )

      const overviewPanel = !data
        ? h('div', { className: 'ltm-empty' }, TEXT.loading)
        : h(
            'div',
            { className: 'ltm-stack' },
            h(
              'div',
              { className: 'ltm-tree-line' },
              h('span', { className: 'ltm-badge neutral' }, h('i'), `${TEXT.mode} ${currentMode?.name ?? preset ?? 'default'}`),
              badge(data.enabled === true ? 'ok' : 'neutral', data.enabled === true ? TEXT.enabled : TEXT.disabled),
              h('code', { className: 'ltm-root-path', title: data.root ?? '' }, data.root ?? ''),
            ),
            coreCard,
            statsStrip,
            notice ? h('div', { className: 'ltm-notice success', role: 'status', 'aria-live': 'polite' }, notice) : null,
            maintenanceGrid,
            h(
              'div',
              { className: 'ltm-section-heading' },
              h('div', null, h('h3', null, TEXT.componentsTitle), h('p', null, TEXT.componentsDescription)),
            ),
            componentsGrid,
            h(
              'details',
              { className: 'ltm-details' },
              h('summary', null, TEXT.advanced),
              h(
                'dl',
                { className: 'ltm-details-body' },
                h('div', null, h('dt', null, TEXT.root), h('dd', { title: data.root ?? '' }, data.root ?? '—')),
                h('div', null, h('dt', null, TEXT.cwd), h('dd', { title: data.cwd ?? '' }, data.cwd ?? '—')),
                h('div', null, h('dt', null, TEXT.lastDream), h('dd', null, formatTime(data.lastDreamAt ?? 0))),
                h('div', null, h('dt', null, TEXT.coreLastReview), h('dd', null, formatTime(core.lastReviewAt))),
                h('div', null, h('dt', null, TEXT.vectors), h('dd', { title: data.embeddings?.baseURL ?? '' }, data.embeddings?.model || TEXT.vectorsOff)),
                h('div', null, h('dt', null, TEXT.backgroundModel), h('dd', { title: data.models?.dream?.baseURL ?? '' }, dreamModel)),
                h('div', null, h('dt', null, TEXT.index), h('dd', null, String(data.chunks ?? 0))),
                h('div', null, h('dt', null, TEXT.coreLimitLabel), h('dd', null, core.limit > 0 ? formatBytes(core.limit) : TEXT.vectorsOff)),
                h('div', null, h('dt', null, TEXT.citations), h('dd', null, data.citations ? `${data.citations.totalCitations} (${data.citations.repliesWithCitations}/${data.citations.totalTurns})` : '—')),
              ),
            ),
          )

      /* ---------- journal / knowledge library ---------- */

      const libraryPanel = (kind) => {
        const isKnowledge = kind === 'knowledge'
        const files = isKnowledge ? knowledgeFiles : journalFiles
        const shown = visibleFiles(files)
        const directory = isKnowledge ? 'digest/' : 'memory/'
        const doc = parseDocument(preview)
        return h(
          'div',
          { className: 'ltm-stack' },
          h(
            'div',
            { className: 'ltm-library-head' },
            h(
              'div',
              null,
              h('h3', null, isKnowledge ? TEXT.knowledge : TEXT.journal),
              h('p', null, isKnowledge ? TEXT.knowledgeDescription : TEXT.journalDescription),
            ),
            badge('neutral', `${files.length} ${TEXT.fileCount}`),
          ),
          isKnowledge && knowledgeGraph.nodes.length > 0
            ? h(KnowledgeGraph, {
                nodes: knowledgeGraph.nodes,
                edges: knowledgeGraph.edges,
                generatedAt: knowledgeGraph.generatedAt,
                selectedId: selected,
                onOpen: openFile,
                t: TEXT,
              })
            : null,
          h(
            'div',
            { className: 'ltm-file-browser' },
            h(
              'aside',
              { className: 'ltm-file-list', 'aria-label': isKnowledge ? TEXT.knowledge : TEXT.journal },
              h(
                'div',
                { className: 'ltm-file-search' },
                h('input', {
                  className: 'ltm-input',
                  type: 'search',
                  value: fileFilter,
                  placeholder: TEXT.filterPlaceholder,
                  'aria-label': TEXT.searchFiles,
                  onChange: (event) => setFileFilter(event.target.value),
                }),
                h('span', null, String(shown.length)),
              ),
              shown.length === 0
                ? h('div', { className: 'ltm-empty', style: { minHeight: '120px' } }, files.length === 0 ? TEXT.empty : TEXT.noSearchResults)
                : h(
                    'div',
                    { className: 'ltm-file-groups' },
                    ...groupFiles(kind, shown).map((group) => {
                      const key = `${kind}:${group.key}`
                      const open = isGroupOpen(key)
                      return h(
                        'section',
                        { key, className: 'ltm-file-group' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'ltm-file-group-head',
                            'aria-expanded': open ? 'true' : 'false',
                            title: open ? TEXT.collapseGroup : TEXT.expandGroup,
                            onClick: () => toggleGroup(key),
                          },
                          h(
                            'span',
                            { className: 'ltm-group-title' },
                            h('strong', null, group.label),
                            h('small', null, `${directory}${group.key}`),
                          ),
                          h('span', { className: 'ltm-group-count' }, String(group.files.length)),
                          h('i', { className: 'ltm-chevron', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
                        ),
                        open
                          ? h(
                              'div',
                              { className: 'ltm-group-files' },
                              ...group.files.slice(0, 200).map((item) =>
                                h(
                                  'button',
                                  {
                                    key: item.relPath,
                                    type: 'button',
                                    className: `ltm-file-item${item.relPath === selected ? ' active' : ''}`,
                                    title: item.relPath,
                                    'aria-current': item.relPath === selected ? 'true' : undefined,
                                    onClick: () => openFile(item.relPath),
                                  },
                                  h('i', { className: isKnowledge ? 'knowledge' : '', 'aria-hidden': 'true' }, isKnowledge ? 'K' : 'J'),
                                  h(
                                    'span',
                                    null,
                                    h('strong', null, item.name),
                                    h('small', null, item.relPath.slice(directory.length)),
                                  ),
                                ),
                              ),
                            )
                          : null,
                      )
                    }),
                  ),
              shown.length > 200 ? h('div', { className: 'ltm-file-limit' }, TEXT.fileListLimited) : null,
            ),
            h(
              'article',
              { className: 'ltm-document' },
              selected
                ? h(
                    'div',
                    { className: 'ltm-document-preview' },
                    h(
                      'header',
                      { className: 'ltm-document-head' },
                      h(
                        'div',
                        null,
                        h('span', null, isKnowledge ? TEXT.knowledge : TEXT.journal),
                        h('h3', null, fileNameOf(selected)),
                        h('code', { title: selected }, selected),
                      ),
                    ),
                    doc.entries.length > 0
                      ? h(
                          'section',
                          { className: 'ltm-frontmatter' },
                          h('h4', null, TEXT.documentMetadata),
                          h(
                            'dl',
                            null,
                            ...doc.entries.map((entry, index) =>
                              h(
                                'div',
                                { key: `${entry.key}:${index}` },
                                h('dt', null, entry.key),
                                h('dd', null, entry.value.length > 0 ? entry.value : '—'),
                              ),
                            ),
                          ),
                        )
                      : null,
                    isKnowledge
                      ? h(
                          'section',
                          { className: 'ltm-relations' },
                          (() => {
                            const relations = relationsOf(selected)
                            return [
                              h('h4', { key: 'title' }, TEXT.relations),
                              h(
                                'div',
                                { key: 'rel', className: 'ltm-relation-row' },
                                h(
                                  'div',
                                  { key: 'out', className: 'ltm-relation-group' },
                                  h('span', null, TEXT.outbound),
                                  ...relationChips(relations.outbound, 'out'),
                                ),
                                h(
                                  'div',
                                  { key: 'in', className: 'ltm-relation-group' },
                                  h('span', null, TEXT.inbound),
                                  ...relationChips(relations.inbound, 'in'),
                                ),
                              ),
                            ]
                          })(),
                        )
                      : null,
                    h(
                      'section',
                      { className: 'ltm-document-content' },
                      h('h4', null, TEXT.documentContent),
                      h('div', { className: 'ltm-markdown' }, markdownBlock(doc.body, 'md')),
                    ),
                  )
                : h('div', { className: 'ltm-empty' }, TEXT.selectFile),
            ),
          ),
        )
      }

      /* ---------- search ---------- */

      const searchPanel = h(
        'div',
        { className: 'ltm-stack' },
        h(
          'div',
          { className: 'ltm-search-bar' },
          h('input', {
            className: 'ltm-input',
            type: 'search',
            value: query,
            placeholder: TEXT.searchPlaceholder,
            'aria-label': TEXT.searchAriaLabel,
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                runSearch()
              }
            },
          }),
          h(
            'button',
            { type: 'button', className: 'ltm-button primary', onClick: runSearch, disabled: searching },
            searching ? TEXT.searching : TEXT.searchButton,
          ),
        ),
        searching
          ? h('div', { className: 'ltm-empty' }, TEXT.searching)
          : !searchResult
            ? h('div', { className: 'ltm-empty' }, TEXT.searchEmpty)
            : (searchResult.results ?? []).length === 0
              ? h('div', { className: 'ltm-empty' }, TEXT.noResults)
              : h(
                  'div',
                  { className: 'ltm-stack' },
                  ...(searchResult.results ?? []).map((item, index) =>
                    h(
                      'article',
                      { key: `${item.relPath}-${index}`, className: 'ltm-result-card' },
                      h(
                        'div',
                        { className: 'ltm-result-head' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'ltm-result-path',
                            title: item.relPath,
                            onClick: () => {
                              setTab(item.relPath.startsWith('digest/') ? 'knowledge' : 'journal')
                              openFile(item.relPath)
                            },
                          },
                          `${item.relPath}:${item.startLine}-${item.endLine}`,
                        ),
                        badge('neutral', `${TEXT.score} ${Number(item.score).toFixed(4)}`),
                        badge('neutral', `${TEXT.keyword} ${Number(item.bm25Score).toFixed(2)}`),
                        item.vectorScore > 0 ? badge('brand', `${TEXT.vector} ${Number(item.vectorScore).toFixed(3)}`) : null,
                      ),
                      (item.headingPath ?? []).length > 0
                        ? h('p', { className: 'ltm-result-heading' }, item.headingPath.join(' › '))
                        : null,
                      h('div', { className: 'ltm-result-body ltm-markdown' }, markdownBlock(item.text, `hit-${index}`)),
                    ),
                  ),
                ),
      )

      /* ---------- settings ---------- */

      const modesSection = h(
        'section',
        { className: 'ltm-settings-section', 'aria-labelledby': 'ltm-modes-title' },
        h('h4', { id: 'ltm-modes-title' }, TEXT.modesSection),
        h('p', null, TEXT.modesSectionHint),
        h(
          'div',
          { className: 'ltm-settings-fields' },
          ...presetRows.map((row) =>
            h(
              'div',
              { key: row.id, className: 'ltm-mode-row' },
              h(
                'label',
                { className: 'ltm-check' },
                h('input', {
                  type: 'checkbox',
                  checked: row.enabled === true,
                  disabled: workspaceBusy === row.id,
                  onChange: () => toggleWorkspace(row.id, !row.enabled),
                }),
                h('span', null, row.name),
                h('small', { className: 'ltm-mono' }, row.hasMemory ? TEXT.hasMemory : TEXT.noMemory),
              ),
              h(
                'select',
                {
                  className: 'ltm-select',
                  value: row.alias ?? '',
                  disabled: workspaceBusy === row.id,
                  title: TEXT.shareMemory,
                  'aria-label': `${TEXT.shareMemory}: ${row.name}`,
                  onChange: (event) => changeWorkspaceAlias(row.id, event.target.value),
                },
                h('option', { value: '' }, TEXT.shareOwn),
                ...presetRows
                  .filter((other) => other.id !== row.id)
                  .map((other) => h('option', { key: other.id, value: other.id }, `${TEXT.shareWith} ${other.name}`)),
              ),
            ),
          ),
        ),
      )

      const settingsPanel = h(
        'div',
        { className: 'ltm-stack' },
        h(
          'div',
          { className: 'ltm-settings-toolbar' },
          h(
            'div',
            { className: 'ltm-settings-status' },
            h('i', { className: `ltm-dot${dirty ? '' : ' ok'}`, 'aria-hidden': 'true' }),
            h('span', null, dirty ? TEXT.pending : TEXT.savedState),
            dirty ? h('span', { className: 'ltm-pending' }, TEXT.pending) : null,
            settingsFile ? h('code', { title: settingsFile }, settingsFile) : null,
          ),
        ),
        ...settingGroups.map((group) =>
          h(
            'details',
            { key: group.key, className: 'ltm-settings-section', open: true },
            h(
              'summary',
              { className: 'ltm-settings-summary' },
              h('h4', null, group.title),
              group.description ? h('p', null, group.description) : null,
            ),
            h(
              'div',
              { className: 'ltm-settings-fields' },
              ...group.fields.map((field) => {
                const fieldId = `ltm-${group.key}-${field.name}`
                if (field.type === 'boolean') {
                  return h(
                    'label',
                    { key: field.name, className: 'ltm-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: Boolean(field.value),
                      onChange: () => updateSetting(group.key, field.name, !field.value),
                    }),
                    h('span', null, field.label),
                    field.hint ? h('small', null, field.hint) : null,
                  )
                }
                if (field.type === 'select') {
                  return h(
                    'div',
                    { key: field.name, className: 'ltm-field' },
                    h('label', { htmlFor: fieldId }, field.label),
                    h(
                      'select',
                      {
                        id: fieldId,
                        className: 'ltm-input',
                        value: field.value ?? '',
                        onChange: (event) => updateSetting(group.key, field.name, event.target.value),
                      },
                      ...(field.options ?? []).map((option) =>
                        h('option', { key: option.value, value: option.value }, option.label),
                      ),
                    ),
                    field.hint ? h('small', null, field.hint) : null,
                  )
                }
                return h(
                  'div',
                  { key: field.name, className: 'ltm-field' },
                  h('label', { htmlFor: fieldId }, field.label),
                  h('input', {
                    id: fieldId,
                    className: 'ltm-input',
                    type: field.type === 'secret' ? 'password' : 'text',
                    autoComplete: field.type === 'secret' ? 'new-password' : undefined,
                    value: field.value ?? '',
                    placeholder: field.placeholder ?? '',
                    onChange: (event) => updateSetting(group.key, field.name, event.target.value),
                  }),
                  field.type === 'secret'
                    ? h('small', null, field.configured ? TEXT.secretConfigured : TEXT.secretMissing)
                    : null,
                  field.hint ? h('small', null, field.hint) : null,
                )
              }),
            ),
          ),
        ),
        modesSection,
        h(
          'div',
          { className: 'ltm-actions' },
          savedNote ? h('span', { className: 'ltm-saved', role: 'status' }, savedNote) : null,
          h('button', { type: 'button', className: 'ltm-reset', onClick: resetSettings, disabled: saving }, TEXT.reset),
          h(
            'button',
            { type: 'button', className: 'ltm-button primary', onClick: saveSettings, disabled: saving },
            saving ? TEXT.saving : TEXT.save,
          ),
        ),
      )

      const coreStatusLabels = {
        active: TEXT.coreStatusActive,
        retired: TEXT.coreStatusRetired,
        archived: TEXT.coreStatusArchived,
        superseded: TEXT.coreStatusSuperseded,
      }
      // Running (active) entries always come first; the sort is stable so the
      // file order is preserved within each group.
      const coreEntries = [...(Array.isArray(coreAdmin?.entries) ? coreAdmin.entries : [])].sort(
        (left, right) => Number(right.status === 'active') - Number(left.status === 'active'),
      )
      const coreAdminPanel = h(
        'div',
        { className: 'ltm-stack' },
        h(
          'div',
          { className: 'ltm-section-heading' },
          h('div', null, h('h3', null, TEXT.coreAdminTitle), h('p', null, TEXT.coreAdminDesc)),
          h('button', { type: 'button', className: 'ltm-button', onClick: loadCore, disabled: coreBusy.length > 0 }, TEXT.coreAdminRefresh),
        ),
        coreAdminNotice ? h('div', { className: 'ltm-notice success', role: 'status' }, coreAdminNotice) : null,
        coreAdminError ? h('div', { className: 'ltm-notice error', role: 'alert' }, coreAdminError) : null,
        !coreAdmin
          ? h('div', { className: 'ltm-empty' }, TEXT.loading)
          : coreEntries.length === 0
            ? h('div', { className: 'ltm-empty' }, TEXT.coreAdminEmpty)
            : h(
                'div',
                { className: 'ltm-stack' },
                ...coreEntries.map((entry) => {
                  const editing = coreDraft.id === entry.id
                  const busy = coreBusy.endsWith(`:${entry.id}`)
                  const running = entry.status === 'active'
                  return h(
                    'article',
                    { key: entry.id, className: `ltm-result-card${running ? ' is-running' : ''}`, 'data-status': entry.status },
                    h(
                      'div',
                      { className: 'ltm-result-head' },
                      h('strong', null, entry.id),
                      badge(running ? 'run' : 'neutral', coreStatusLabels[entry.status] ?? entry.status),
                      badge('neutral', entry.kind),
                      entry.protected ? badge('warn', TEXT.coreProtected) : null,
                      entry.archivedPath ? h('span', { className: 'ltm-muted', title: entry.archivedPath }, entry.archivedPath) : null,
                    ),
                    editing
                      ? h(
                          'div',
                          { className: 'ltm-stack' },
                          h('textarea', {
                            className: 'ltm-input',
                            rows: 3,
                            value: coreDraft.text,
                            onChange: (event) => setCoreDraft({ id: entry.id, text: event.target.value }),
                          }),
                          h(
                            'div',
                            { className: 'ltm-card-actions' },
                            h('button', { type: 'button', className: 'ltm-button primary', disabled: busy || coreDraft.text.trim().length === 0, onClick: () => runCoreAction('update', entry, coreDraft.text) }, coreBusy ? TEXT.coreBusy : TEXT.coreSave),
                            h('button', { type: 'button', className: 'ltm-button', disabled: busy, onClick: () => setCoreDraft({ id: '', text: '' }) }, TEXT.coreCancel),
                          ),
                        )
                      : h('div', { className: 'ltm-markdown' }, markdownBlock(entry.text, `core-${entry.id}`)),
                    !editing
                      ? h(
                          'div',
                          { className: 'ltm-card-actions' },
                          entry.status === 'active'
                            ? h('button', { type: 'button', className: 'ltm-button', disabled: busy, onClick: () => setCoreDraft({ id: entry.id, text: entry.text }) }, TEXT.coreEdit)
                            : null,
                          entry.status === 'active'
                            ? h('button', { type: 'button', className: 'ltm-button', disabled: busy, onClick: () => runCoreAction('retire', entry) }, TEXT.coreRetire)
                            : null,
                          (entry.status === 'retired' || entry.status === 'archived')
                            ? h('button', { type: 'button', className: 'ltm-button', disabled: busy, onClick: () => runCoreAction('restore', entry) }, TEXT.coreRestore)
                            : null,
                        )
                      : null,
                  )
                }),
              ),
        h(
          'section',
          { className: 'ltm-card' },
          h('h4', null, TEXT.coreAuditTitle),
          (coreAdmin?.audit ?? []).length === 0
            ? h('p', { className: 'ltm-muted' }, TEXT.coreAuditEmpty)
            : h(
                'ul',
                { className: 'ltm-section-list' },
                ...(coreAdmin?.audit ?? []).map((event, index) =>
                  h(
                    'li',
                    { key: `${event.at ?? ''}:${index}`, className: 'ltm-section-item' },
                    h('span', null, `${formatTime(event.at)} · ${event.action ?? ''} ${event.entryId ?? ''}`),
                    h('span', { className: 'ltm-muted' }, event.reason ?? ''),
                  ),
                ),
              ),
        ),
      )

      /* ---------- page ---------- */

      const TABS = [
        ['overview', TEXT.tabOverview],
        ['journal', TEXT.tabJournal],
        ['knowledge', TEXT.tabKnowledge],
        ['search', TEXT.tabSearch],
        ['core', TEXT.tabCore],
        ['settings', TEXT.tabSettings],
      ]
      const PANELS = {
        overview: overviewPanel,
        journal: libraryPanel('journal'),
        knowledge: libraryPanel('knowledge'),
        search: searchPanel,
        core: coreAdminPanel,
        settings: settingsPanel,
      }
      const selectTab = (key) => {
        setTab(key)
        if (key === 'journal' || key === 'knowledge') {
          setFileFilter('')
          setCollapsedGroups({})
        }
      }
      const onTabKeyDown = (event, index) => {
        let next = index
        if (event.key === 'ArrowRight') next = (index + 1) % TABS.length
        else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = TABS.length - 1
        else return
        event.preventDefault()
        const [key] = TABS[next]
        selectTab(key)
        const target = tabRefs.current[key]
        if (target && typeof target.focus === 'function') target.focus()
      }

      return h(
        'div',
        { className: 'ltm-page' },
        h(
          'header',
          { className: 'ltm-page-header' },
          h(
            'div',
            null,
            h('h2', null, TEXT.title, h('span', { className: 'ltm-version', title: TEXT.versionTitle }, `v${PANEL_VERSION}`)),
            h('p', null, TEXT.subtitle),
          ),
          h(
            'div',
            { className: 'ltm-header-actions' },
            h(
              'select',
              {
                className: 'ltm-select',
                value: preset,
                'aria-label': TEXT.modeSelectHint,
                title: TEXT.modeSelectHint,
                onChange: (event) => changePreset(event.target.value),
              },
              ...presetRows.map((row) =>
                h('option', { key: row.id, value: row.id }, `${row.name}${row.enabled ? '' : ` · ${TEXT.disabled}`}`),
              ),
            ),
            coreFile
              ? h('button', { type: 'button', className: 'ltm-button', onClick: () => { setTab('journal'); openFile('MEMORY.md') } }, TEXT.openCore)
              : null,
            h('button', { type: 'button', className: 'ltm-button', onClick: refresh, disabled: loading }, TEXT.refresh),
          ),
        ),
        h(
          'nav',
          { className: 'ltm-tabs', role: 'tablist', 'aria-label': TEXT.navTitle },
          ...TABS.map(([key, label], index) =>
            h(
              'button',
              {
                key,
                ref: (node) => { tabRefs.current[key] = node },
                type: 'button',
                role: 'tab',
                id: `ltm-tab-${key}`,
                'aria-selected': tab === key ? 'true' : 'false',
                'aria-controls': `ltm-panel-${key}`,
                tabIndex: tab === key ? 0 : -1,
                className: `ltm-tab${tab === key ? ' active' : ''}`,
                onClick: () => selectTab(key),
                onKeyDown: (event) => onTabKeyDown(event, index),
              },
              label,
            ),
          ),
        ),
        h(
          'section',
          {
            className: 'ltm-tab-panel',
            id: `ltm-panel-${tab}`,
            role: 'tabpanel',
            'aria-labelledby': `ltm-tab-${tab}`,
            tabIndex: 0,
          },
          error ? h('div', { className: 'ltm-notice error', role: 'alert', style: { marginBottom: '12px' } }, `${TEXT.loadFailed}: ${error}`) : null,
          loading && !data ? h('div', { className: 'ltm-empty' }, TEXT.loading) : null,
          error && !data ? null : (PANELS[tab] ?? overviewPanel),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'long-term-memory',
              order: 30,
              label: () => TEXT.navTitle,
            },
            Panel,
          ),
        )
      },
    }
  },
})
