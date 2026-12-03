/**
 * EXCO Chatbot Mode Page
 * Main chat interface with conversations, messages, and AI interaction
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Send,
  Paperclip,
  Mic,
  Copy,
  Check,
  RotateCcw,
  MoreVertical,
  Archive,
  Loader2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  Plus,
  ArrowUp,
  Cpu,
  RefreshCw,
  Search,
  Zap,
  Brain,
  Sparkles,
  FileText,
  AudioLines,
  AlertTriangle,
  FolderOpen,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  CheckCircle2,
  XCircle,
  Edit3,
  Trash2,
  FolderTree,
  Play,
} from 'lucide-react';
import { marked } from 'marked';
import {
  cn,
  formatRelativeTime,
  formatFileSize,
  classifyModelCategory,
  computeModelBenchmarks,
  compareModelsByRecencyAndScore,
  scoreModelForWorkflowCategory,
  getProviderDisplayName,
  WORKFLOW_CATEGORIES,
  parseVoiceSession,
  stripLeakedReasoning,
  type ModelCategory,
  type WorkflowSelection,
} from '@shared/utils';
import type { PermissionLevel, VoiceSessionPayload } from '@shared/types';
import { VisualOverlay } from '../components/VisualOverlay';
import { InfoTip } from '../components/InfoTip';
import { VoiceChatPopup } from '../components/VoiceChatPopup';
import { VoiceTranscriptCard } from '../components/VoiceTranscriptCard';
import { useVoiceSettingsStore } from '../stores/voiceSettingsStore';
import { useWorkspaceStore } from '../stores/workspaceStore';
import { useDismissOutside } from '../hooks/useDismissOutside';
import { useThemeStore, getSegmentStyle, resolveActiveWallpaper } from '../stores/themeStore';
import { buildActiveSkillContext } from '../stores/skillsStore';
import { sanitizeHtml } from '../utils/sanitizeHtml';
import {
  deriveDefaultChatTitle,
  getChatFolders,
  addChatFolder,
  removeChatFolder,
  isChatTitleCustom,
  type ChatFolderRef,
} from '../utils/chatHelpers';

// Configure marked for code highlighting
marked.setOptions({
  breaks: true,
  gfm: true,
});

interface AgentStep {
  id: string;
  tool: string;
  args: Record<string, any>;
  thought?: string;
  major: boolean;
  status: 'pending-approval' | 'running' | 'completed' | 'denied' | 'error';
  output?: string;
  error?: string;
}

interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string | any[];
  createdAt: number;
  modelId?: string;
  providerId?: string;
  status: 'pending' | 'streaming' | 'complete' | 'error';
  tokens?: { inputTokens: number; outputTokens: number; totalTokens: number };
  toolCalls?: any[];
  steps?: AgentStep[];
}

interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  modelId: string;
  providerId: string;
}

const ChatbotMode: React.FC = () => {
  const navigate = useNavigate();
  const params = useParams();
  const conversationId = params.id as string | undefined;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [selectedKeyId, setSelectedKeyId] = useState<string>('');
  const [apiKeys, setApiKeys] = useState<any[]>([]);
  const [showKeySelector, setShowKeySelector] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>('category-best');
  const [preferredFailover, setPreferredFailover] = useState<boolean>(() => localStorage.getItem('exco:chat:preferred-failover') !== 'false');
  const [chatFolders, setChatFolders] = useState<ChatFolderRef[]>(() => getChatFolders(conversationId));
  const [accessLevel, setAccessLevel] = useState<PermissionLevel>(() => {
    const saved = localStorage.getItem('exco:access-limiter');
    return saved === 'ask' || saved === 'selected-folder' || saved === 'full-access' ? saved : 'selected-folder';
  });
  const [showAccessMenu, setShowAccessMenu] = useState(false);
  const accessMenuRef = useRef<HTMLDivElement>(null);
  useDismissOutside(showAccessMenu, accessMenuRef, () => setShowAccessMenu(false));
  const { loadFileTree } = useWorkspaceStore();
  const [availableModels, setAvailableModels] = useState<any[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [usageSummary, setUsageSummary] = useState<{ tokensUsed: number; tokenCap: number | null; requests: number; source: string } | null>(null);
  const [showModelSelector, setShowModelSelector] = useState(false);
  const [modelSearchQuery, setModelSearchQuery] = useState('');
  const [workflowMode, setWorkflowMode] = useState<WorkflowSelection>('standard');
  const [modelCategoryTab, setModelCategoryTab] = useState<ModelCategory>('standard');
  const [showModeSelector, setShowModeSelector] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceChatActive, setVoiceChatActive] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<Array<{
    id: string;
    name: string;
    mimeType: string;
    size: number;
    base64: string;
    textContent?: string;
    imageUrl?: string;
  }>>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [liveRoutingStatus, setLiveRoutingStatus] = useState<string>('');
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([]);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const activeWorkRunIdRef = useRef<string>('');
  const [openModelInfoId, setOpenModelInfoId] = useState<string | null>(null);
  const [openFailoverInfoId, setOpenFailoverInfoId] = useState<string | null>(null);
  const [failoverNotes, setFailoverNotes] = useState<Record<string, string>>({});
  const [errorsFacedByMsgId, setErrorsFacedByMsgId] = useState<Record<string, string[]>>({});
  const [messageVersions, setMessageVersions] = useState<
    Record<
      string,
      Array<{
        content: string | any[];
        status: Message['status'];
        modelId?: string;
        providerId?: string;
        tokens?: Message['tokens'];
        failoverNote?: string;
        errorsFaced?: string[];
        userContent?: string | any[];
        userMessageId?: string;
        createdAt: number;
      }>
    >
  >({});
  const [activeVersionIndex, setActiveVersionIndex] = useState<Record<string, number>>({});
  const [editingUserMessageId, setEditingUserMessageId] = useState<string | null>(null);
  const [editingUserText, setEditingUserText] = useState<string>('');

  useEffect(() => {
    if (!openModelInfoId && !openFailoverInfoId) return;
    const close = () => {
      setOpenModelInfoId(null);
      setOpenFailoverInfoId(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [openModelInfoId, openFailoverInfoId]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modelSelectorRef = useRef<HTMLDivElement>(null);
  const modeSelectorRef = useRef<HTMLDivElement>(null);
  const activeConversationIdRef = useRef<string | undefined>(conversationId);
  const justCreatedConvIdRef = useRef<string | null>(null);
  const deletedConversationsRef = useRef<Set<string>>(new Set());
  const activeRequestTokenRef = useRef<number>(0);
  const pendingFailoverNoteRef = useRef<string | null>(null);

  useDismissOutside(showModelSelector, modelSelectorRef, () => setShowModelSelector(false));
  useDismissOutside(showModeSelector, modeSelectorRef, () => setShowModeSelector(false));
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const audioChunksRef = useRef<Float32Array[]>([]);
  const speechRecRef = useRef<any>(null);
  const speechLiveTextRef = useRef<string>('');

  const loadApiKeys = async (preferredKeyId?: string) => {
    try {
      const keys = await window.exco.keys.list();
      const list = keys || [];
      setApiKeys(list);

      if (list.length > 0) {
        const savedKeyId = localStorage.getItem('exco:chat:preferred-key-id');
        const nextKeyId =
          (preferredKeyId && list.some((k: any) => k.id === preferredKeyId) && preferredKeyId) ||
          (savedKeyId && list.some((k: any) => k.id === savedKeyId) && savedKeyId) ||
          (list.some((k: any) => k.id === selectedKeyId) && selectedKeyId) ||
          list[0].id;
        setSelectedKeyId(nextKeyId);
        if (preferredKeyId) {
          setSelectedModel('category-best');
          localStorage.setItem('exco:chat:preferred-model', 'category-best');
        }
        await loadModelsAndUsage(nextKeyId);
      } else {
        setSelectedKeyId('');
        setUsageSummary(null);
        await loadModelsAndUsage('');
      }
    } catch (err) {
      console.error('Failed to load API keys:', err);
    }
  };

  const formatCompactTokens = (num: number | null | undefined): string => {
    if (num === null || num === undefined) return '0';
    if (num === 0) return '0';
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(num % 1_000_000 === 0 ? 0 : 1)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(num % 1_000 === 0 ? 0 : 1)}K`;
    return String(num);
  };

  const loadModelsAndUsage = useCallback(async (keyIdOverride?: string) => {
    const activeId = keyIdOverride ?? selectedKeyId;
    setLoadingModels(true);
    try {
      const targetKeyId = activeId || apiKeys[0]?.id;
      const [models, usage] = await Promise.all([
        window.exco.providers.listModels({ allKeys: true, keyId: targetKeyId }),
        targetKeyId ? window.exco.providers.getUsage({ keyId: targetKeyId }) : Promise.resolve(null),
      ]);
      setAvailableModels(Array.isArray(models) ? models : []);
      if (usage) setUsageSummary(usage);
    } catch (err) {
      console.error('Failed to load models/usage:', err);
    } finally {
      setLoadingModels(false);
    }
  }, [selectedKeyId, apiKeys]);

  // Load models & token usage whenever selected API key changes or on initial mount
  useEffect(() => {
    loadModelsAndUsage(selectedKeyId || undefined);
  }, [selectedKeyId, apiKeys.length]);

  // Load conversations and API keys on mount
  useEffect(() => {
    loadConversations();
    loadApiKeys();

    const handleKeysUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ keyId?: string }>).detail;
      loadApiKeys(detail?.keyId);
      loadModelsAndUsage(detail?.keyId);
    };
    const handleModelPrefUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ modelId?: string; workflowMode?: WorkflowSelection }>).detail;
      if (detail?.modelId) setSelectedModel(detail.modelId);
      if (detail?.workflowMode) {
        setWorkflowMode(detail.workflowMode);
        setModelCategoryTab(detail.workflowMode);
      }
    };
    const handleConvDeleted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string }>).detail;
      if (!detail?.id) return;
      deletedConversationsRef.current.add(detail.id);
      if (activeConversationIdRef.current === detail.id) {
        activeRequestTokenRef.current += 1;
        setLoading(false);
        setStreaming(false);
        setLiveRoutingStatus('');
        setStreamingContent('');
        setAttachedFiles([]);
        setMessages([]);
      }
    };
    const unsubProgress = window.exco.chat.onChatProgress?.((ev: any) => {
      if (!ev || ev.conversationId !== activeConversationIdRef.current) return;
      if (deletedConversationsRef.current.has(ev.conversationId)) return;
      if (ev.type === 'done') {
        setLiveRoutingStatus('');
        setStreamingContent('');
        // Capture failover notice for collapsible display
        if (ev.failoverNote && ev.conversationId) {
          pendingFailoverNoteRef.current = ev.failoverNote;
        }
      } else if (ev.type === 'chunk' && typeof ev.content === 'string') {
        setStreamingContent(ev.content);
      } else if (ev.statusText) {
        setLiveRoutingStatus(ev.statusText);
      } else if (ev.type === 'routing' && ev.modelId) {
        setLiveRoutingStatus(`Generating reply with ${ev.modelId}...`);
      }
    });
    window.addEventListener('exco:keys-updated', handleKeysUpdate as EventListener);
    window.addEventListener('exco:model-preference-updated', handleModelPrefUpdate as EventListener);
    window.addEventListener('exco:conversation-deleted', handleConvDeleted as EventListener);
    return () => {
      window.removeEventListener('exco:keys-updated', handleKeysUpdate as EventListener);
      window.removeEventListener('exco:model-preference-updated', handleModelPrefUpdate as EventListener);
      window.removeEventListener('exco:conversation-deleted', handleConvDeleted as EventListener);
      unsubProgress?.();
    };
  }, []);

  // Sync attached folders for the active conversation
  useEffect(() => {
    const syncFolders = () => {
      const folders = getChatFolders(conversationId);
      setChatFolders(folders);
      folders.forEach(f => {
        void window.exco.workspace.open(f.path).catch(() => {}).then(() => loadFileTree(f.path));
      });
    };
    syncFolders();
    const onFoldersUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ conversationId?: string }>).detail;
      if (!detail?.conversationId || detail.conversationId === conversationId) {
        syncFolders();
      }
    };
    window.addEventListener('exco:chat-folders-updated', onFoldersUpdated);
    return () => window.removeEventListener('exco:chat-folders-updated', onFoldersUpdated);
  }, [conversationId, loadFileTree]);

  const handleSelectFolder = async () => {
    try {
      const folder = await window.exco.workspace.select();
      if (!folder) return;
      let targetConvId = conversationId;
      if (!targetConvId) {
        const activeKey = apiKeys.find((k: any) => k.id === selectedKeyId) || apiKeys[0];
        const newConv = await window.exco.chat.createConversation({
          title: folder.name || 'New Chat',
          modelId: selectedModel === 'category-best' ? 'default' : selectedModel,
          providerId: activeKey?.providerId || 'custom',
        });
        targetConvId = newConv.id;
        justCreatedConvIdRef.current = targetConvId;
        activeConversationIdRef.current = targetConvId;
        setConversations(prev => [newConv, ...prev]);
        navigate(`/chat/${newConv.id}`, { replace: true });
      }
      const nextFolders = addChatFolder(targetConvId, { name: folder.name, path: folder.path });
      setChatFolders(nextFolders);
      await loadFileTree(folder.path);
      window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
      window.dispatchEvent(
        new CustomEvent('exco:expand-chat-folder', {
          detail: { conversationId: targetConvId, folderPath: folder.path },
        })
      );
    } catch (err) {
      console.error('Failed to select folder:', err);
    }
  };

  const handleStartLiveVoiceChat = async () => {
    if (voiceChatActive) {
      window.dispatchEvent(new CustomEvent('exco:voice-chat-restore'));
      return;
    }
    if (isRecording) {
      cleanupAudioCapture();
      setIsRecording(false);
    }
    setVoiceError(null);
    if (!conversationId) {
      try {
        const activeKey = apiKeys.find((k: any) => k.id === selectedKeyId) || apiKeys[0];
        const newConv = await window.exco.chat.createConversation({
          title: 'New Chat',
          modelId: selectedModel === 'category-best' ? 'default' : selectedModel,
          providerId: activeKey?.providerId || 'custom',
        });
        justCreatedConvIdRef.current = newConv.id;
        activeConversationIdRef.current = newConv.id;
        setConversations(prev => [newConv, ...prev]);
        window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
        navigate(`/chat/${newConv.id}`, { replace: true });
      } catch (err) {
        console.error('Failed to create chat for live voice:', err);
      }
    }
    setVoiceChatActive(true);
  };

  // Load messages, cancel pending spinner state, and restore composer focus when conversation changes
  useEffect(() => {
    activeConversationIdRef.current = conversationId;

    // If this navigation came from handleSendMessage auto-creating a chat from the empty view,
    // keep the active send request & spinner alive instead of cancelling our own request!
    if (conversationId && justCreatedConvIdRef.current === conversationId) {
      justCreatedConvIdRef.current = null;
      return;
    }

    activeRequestTokenRef.current += 1;
    setLoading(false);
    setStreaming(false);
    setLiveRoutingStatus('');
    setStreamingContent('');
    setAttachedFiles([]);

    if (conversationId) {
      loadMessages(conversationId);
      try {
        const savedErrors = localStorage.getItem(`exco:msg-errors:${conversationId}`);
        setErrorsFacedByMsgId(savedErrors ? JSON.parse(savedErrors) : {});
        const savedNotes = localStorage.getItem(`exco:msg-notes:${conversationId}`);
        setFailoverNotes(savedNotes ? JSON.parse(savedNotes) : {});
        const savedVersions = localStorage.getItem(`exco:msg-versions:${conversationId}`);
        if (savedVersions) {
          const parsed = JSON.parse(savedVersions);
          setMessageVersions(parsed.versions || {});
          setActiveVersionIndex(parsed.activeIndex || {});
        } else {
          setMessageVersions({});
          setActiveVersionIndex({});
        }
      } catch {
        setErrorsFacedByMsgId({});
        setFailoverNotes({});
        setMessageVersions({});
        setActiveVersionIndex({});
      }
    } else {
      setMessages([]);
      setErrorsFacedByMsgId({});
      setFailoverNotes({});
      setMessageVersions({});
      setActiveVersionIndex({});
    }
    const timer = setTimeout(() => {
      textareaRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [conversationId]);

  // Subscribe to real-time autonomous workspace agent steps & file changes
  useEffect(() => {
    if (!window.exco.work?.onAgentEvent) return;
    const unsub = window.exco.work.onAgentEvent((ev: any) => {
      if (!ev || !activeWorkRunIdRef.current || ev.runId !== activeWorkRunIdRef.current) return;
      if (ev.type === 'status' && ev.message) {
        setLiveRoutingStatus(ev.message);
      } else if ((ev.type === 'step-update' || ev.type === 'approval-required') && ev.step) {
        setLiveSteps(prev => {
          const exists = prev.some(s => s.id === ev.step.id);
          return exists ? prev.map(s => (s.id === ev.step.id ? ev.step : s)) : [...prev, ev.step];
        });
      } else if (ev.type === 'files-changed') {
        chatFolders.forEach(f => {
          void loadFileTree(f.path);
        });
      }
    });
    return () => unsub();
  }, [chatFolders, loadFileTree]);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingContent, liveSteps]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
    }
  }, [input]);

  const loadConversations = async () => {
    try {
      const convs = await window.exco.chat.listConversations();
      setConversations((convs || []).filter((c: any) => !String(c?.title || '').startsWith('[Work] ')));
    } catch (error) {
      console.error('Failed to load conversations:', error);
    }
  };

  const loadMessages = async (id: string) => {
    const reqToken = activeRequestTokenRef.current;
    try {
      const msgs = await window.exco.chat.getMessages(id);
      if (
        activeRequestTokenRef.current !== reqToken ||
        activeConversationIdRef.current !== id ||
        deletedConversationsRef.current.has(id)
      ) {
        return;
      }
      const mapped: Message[] = (msgs || []).map((m: any) => ({
        ...m,
        steps: Array.isArray(m.toolCalls)
          ? m.toolCalls.map((tc: any) => ({
              id: tc.id,
              tool: tc.name,
              args: tc.arguments || {},
              thought: tc.arguments?.__thought,
              major: Boolean(tc.arguments?.__major),
              status: tc.status === 'completed' ? 'completed' : tc.status === 'error' ? 'error' : 'completed',
              output: tc.result,
              error: tc.error,
            }))
          : undefined,
      }));
      setMessages(mapped);
    } catch (error) {
      console.error('Failed to load messages:', error);
    }
  };

  const handleFilesAdded = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const loaded = await Promise.all(
      files.map(
        file =>
          new Promise<{
            id: string;
            name: string;
            mimeType: string;
            size: number;
            base64: string;
            textContent?: string;
            imageUrl?: string;
          }>(resolve => {
            const reader = new FileReader();
            reader.onload = () => {
              const buffer = reader.result as ArrayBuffer;
              const bytes = new Uint8Array(buffer);
              let binary = '';
              const chunkSize = 0x8000;
              for (let i = 0; i < bytes.length; i += chunkSize) {
                binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
              }
              const base64 = btoa(binary);
              const mime = file.type || 'application/octet-stream';

              const isImage = mime.startsWith('image/');
              let textContent: string | undefined;
              const isTextExt = /\.(txt|md|markdown|json|csv|tsv|xml|yaml|yml|toml|ini|cfg|conf|env|log|sql|ts|tsx|js|jsx|mjs|cjs|py|java|c|cpp|h|hpp|cs|go|rs|rb|php|html|htm|css|scss|less|sh|bash|zsh|ps1|bat|svg|graphql|proto|r|swift|kt)$/i.test(
                file.name
              );
              const isTextMime =
                mime.startsWith('text/') ||
                mime.includes('json') ||
                mime.includes('xml') ||
                mime.includes('javascript') ||
                mime.includes('typescript') ||
                mime.includes('yaml') ||
                mime.includes('csv');

              if (!isImage && (isTextExt || isTextMime || file.size <= 256 * 1024)) {
                try {
                  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 250 * 1024));
                  // Treat as readable text only if there are no null bytes and ratio of printable chars is high
                  if (!decoded.includes('\u0000')) {
                    textContent = decoded;
                  }
                } catch {}
              }

              resolve({
                id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                name: file.name,
                mimeType: mime,
                size: file.size,
                base64,
                textContent,
                imageUrl: isImage ? `data:${mime};base64,${base64}` : undefined,
              });
            };
            reader.readAsArrayBuffer(file);
          })
      )
    );

    setAttachedFiles(prev => [...prev, ...loaded]);
  };

  const encodeSamplesToWavBase64 = (chunks: Float32Array[], sourceRate: number): string => {
    const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
    if (totalLength === 0) return '';
    const merged = new Float32Array(totalLength);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    const targetRate = 16000;
    const ratio = sourceRate / targetRate;
    const targetLength = Math.max(1, Math.round(merged.length / ratio));
    const downsampled = new Int16Array(targetLength);
    for (let i = 0; i < targetLength; i++) {
      const idx = Math.min(merged.length - 1, Math.floor(i * ratio));
      const s = Math.max(-1, Math.min(1, merged[idx]));
      downsampled[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }

    const buffer = new ArrayBuffer(44 + downsampled.length * 2);
    const view = new DataView(buffer);
    const writeStr = (pos: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + downsampled.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, downsampled.length * 2, true);
    for (let i = 0; i < downsampled.length; i++) {
      view.setInt16(44 + i * 2, downsampled[i], true);
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(binary);
  };

  const cleanupAudioCapture = () => {
    try { speechRecRef.current?.stop?.(); } catch {}
    speechRecRef.current = null;
    try { audioProcessorRef.current?.disconnect(); } catch {}
    audioProcessorRef.current = null;
    try { audioCtxRef.current?.close(); } catch {}
    audioCtxRef.current = null;
    try {
      audioStreamRef.current?.getTracks().forEach(t => t.stop());
    } catch {}
    audioStreamRef.current = null;
  };

  useEffect(() => {
    return () => {
      cleanupAudioCapture();
    };
  }, []);

  const handleToggleVoiceInput = async () => {
    if (isTranscribing) return;
    setVoiceError(null);

    if (isRecording) {
      const sampleRate = audioCtxRef.current?.sampleRate || 48000;
      const chunks = [...audioChunksRef.current];
      const liveText = speechLiveTextRef.current.trim();
      setIsRecording(false);
      cleanupAudioCapture();

      if (liveText) {
        setInput(prev => (prev ? `${prev.trimEnd()} ${liveText}` : liveText));
        speechLiveTextRef.current = '';
        textareaRef.current?.focus();
        return;
      }

      const wavBase64 = encodeSamplesToWavBase64(chunks, sampleRate);
      if (!wavBase64) {
        setVoiceError('No audio captured. Hold or speak clearly before stopping.');
        return;
      }

      setIsTranscribing(true);
      try {
        const voiceCfg = useVoiceSettingsStore.getState();
        const res = await window.exco.chat.transcribeAudio({
          wavBase64,
          keyId: selectedKeyId || undefined,
          preferredEngine: voiceCfg.speechEngine,
          language: voiceCfg.speechLanguage || 'en',
        });
        if (res?.text?.trim()) {
          const cleanText = res.text.trim();
          setInput(prev => (prev ? `${prev.trimEnd()} ${cleanText}` : cleanText));
          textareaRef.current?.focus();
        } else {
          setVoiceError(res?.error || 'Could not recognize speech. Try speaking closer to the microphone.');
        }
      } catch (err: any) {
        setVoiceError(err?.message || 'Voice transcription failed.');
      } finally {
        setIsTranscribing(false);
      }
      return;
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setVoiceError('Microphone capture is not supported in this window.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);

      audioChunksRef.current = [];
      speechLiveTextRef.current = '';
      processor.onaudioprocess = (ev) => {
        const channel = ev.inputBuffer.getChannelData(0);
        audioChunksRef.current.push(new Float32Array(channel));
      };
      source.connect(processor);
      processor.connect(ctx.destination);

      audioStreamRef.current = stream;
      audioCtxRef.current = ctx;
      audioProcessorRef.current = processor;

      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = 'en-US';
          rec.onresult = (event: any) => {
            let finalText = '';
            for (let i = 0; i < event.results.length; i++) {
              finalText += event.results[i][0].transcript + ' ';
            }
            speechLiveTextRef.current = finalText.trim();
          };
          rec.onerror = () => {
            // Ignore Chromium SpeechRecognition network errors; WAV backend transcriber handles it on stop
          };
          rec.start();
          speechRecRef.current = rec;
        } catch {
          // Optional Web Speech live helper failed; WAV capture continues cleanly
        }
      }

      setIsRecording(true);
    } catch (err: any) {
      cleanupAudioCapture();
      setVoiceError(err?.message || 'Microphone access denied or unavailable.');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && attachedFiles.length === 0) || loading || streaming) return;

    let currentKeys = apiKeys;
    if (currentKeys.length === 0) {
      const freshKeys = await window.exco.keys.list().catch(() => []);
      if (Array.isArray(freshKeys) && freshKeys.length > 0) {
        currentKeys = freshKeys;
        setApiKeys(freshKeys);
        if (!selectedKeyId) setSelectedKeyId(freshKeys[0].id);
      }
    }

    if (currentKeys.length === 0) {
      window.dispatchEvent(new CustomEvent('exco:open-sidebar-tool', { detail: { tool: 'api-keys' } }));
      setMessages(prev => [
        ...prev,
        {
          id: `user-${Date.now()}`,
          conversationId: conversationId || 'new',
          role: 'user',
          content: input.trim(),
          createdAt: Date.now(),
          status: 'complete',
        },
        {
          id: `err-${Date.now()}`,
          conversationId: conversationId || 'new',
          role: 'assistant',
          content: '⚠️ **API Key Required**: Please open **Sidebar → API Keys**, name your key, and paste your API key to start chatting.',
          createdAt: Date.now(),
          status: 'complete',
        },
      ]);
      setInput('');
      return;
    }

    const content = input.trim();
    const filesToSend = [...attachedFiles];
    const effectiveContent =
      content || (filesToSend.length > 0 ? `Analyze attached file${filesToSend.length > 1 ? 's' : ''}: ${filesToSend.map(f => f.name).join(', ')}` : '');
    const reqToken = ++activeRequestTokenRef.current;
    const tempUserId = `temp-user-${Date.now()}`;
    const optimisticUserMsg: Message = {
      id: tempUserId,
      conversationId: conversationId || 'pending',
      role: 'user',
      content: effectiveContent,
      createdAt: Date.now(),
      status: 'complete',
    };
    setInput('');
    setAttachedFiles([]);
    setStreamingContent('');
    setLiveRoutingStatus(conversationId ? 'Routing request in Chat...' : 'Creating new chat...');
    setMessages(prev => [...prev, optimisticUserMsg]);
    setLoading(true);

    let targetConvId = conversationId;
    try {
      const attachmentsPayload = filesToSend.map(f =>
        f.imageUrl
          ? { type: 'image', imageUrl: f.imageUrl, fileData: { name: f.name, mimeType: f.mimeType, size: f.size, base64: f.base64 } }
          : { type: 'file', fileData: { name: f.name, mimeType: f.mimeType, size: f.size, base64: f.base64, textContent: f.textContent } }
      );

      const selectedModelObj = availableModels.find((m: any) => m.id === selectedModel);
      const activeKey =
        (selectedModelObj?.keyId ? currentKeys.find((k: any) => k.id === selectedModelObj.keyId) : undefined) ||
        currentKeys.find((k: any) => k.id === selectedKeyId) ||
        currentKeys[0];
      const providerId = activeKey?.providerId || 'custom';

      if (!targetConvId) {
        // Create new conversation automatically when sending from unselected/empty state
        const initialTitle = content ? deriveDefaultChatTitle(content) : filesToSend[0]?.name || 'New Chat';
        const newConv = await window.exco.chat.createConversation({
          title: initialTitle,
          modelId: selectedModel === 'category-best' ? 'default' : selectedModel,
          providerId,
        });
        targetConvId = newConv.id;
        if (activeRequestTokenRef.current !== reqToken || deletedConversationsRef.current.has(targetConvId)) {
          await window.exco.chat.deleteConversation(targetConvId).catch(() => {});
          return;
        }
        justCreatedConvIdRef.current = targetConvId;
        activeConversationIdRef.current = targetConvId;
        setConversations(prev => [newConv, ...prev]);
        window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
        navigate(`/chat/${newConv.id}`, { replace: true });
      } else if (content && !isChatTitleCustom(targetConvId)) {
        const existingConv = conversations.find(c => c.id === targetConvId);
        const existingTitle = (existingConv?.title || '').trim();
        const folderNames = chatFolders.map(f => f.name.trim());
        if (!existingTitle || existingTitle === 'New Chat' || existingTitle === 'New Conversation' || folderNames.includes(existingTitle)) {
          const autoTitle = deriveDefaultChatTitle(content);
          if (autoTitle && autoTitle !== existingTitle) {
            await window.exco.chat.updateConversation({ id: targetConvId, updates: { title: autoTitle } }).catch(() => {});
            setConversations(prev => prev.map(c => (c.id === targetConvId ? { ...c, title: autoTitle } : c)));
            window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
          }
        }
      }

      if (chatFolders.length > 0 && window.exco.work?.runAgent) {
        const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        activeWorkRunIdRef.current = runId;
        setLiveSteps([]);
        setLiveRoutingStatus(`Working in ${chatFolders[0].name}...`);
        const workResult: any = await window.exco.work.runAgent({
          runId,
          conversationId: targetConvId,
          workspacePath: chatFolders[0].path,
          workspacePaths: chatFolders.map(f => f.path),
          prompt: effectiveContent,
          attachments: attachmentsPayload,
          keyId: activeKey?.id,
          modelId: selectedModel === 'category-best' ? undefined : selectedModel,
          providerId,
          preferredFailover,
          workflowMode,
          accessLevel,
          skillContext: buildActiveSkillContext(effectiveContent),
        });
        if (
          workResult?.aborted ||
          activeRequestTokenRef.current !== reqToken ||
          deletedConversationsRef.current.has(targetConvId) ||
          activeConversationIdRef.current !== targetConvId
        ) {
          return;
        }
        if (workResult?.userMessage && workResult?.assistantMessage) {
          const msgId = workResult.assistantMessage.id;
          const workErrors = Array.isArray((workResult as any).errorsFaced) ? (workResult as any).errorsFaced : [];
          const workNote = (workResult as any).failoverNote;
          if (workErrors.length > 0 && msgId) {
            setErrorsFacedByMsgId(prev => {
              const next = { ...prev, [msgId]: workErrors };
              try { localStorage.setItem(`exco:msg-errors:${targetConvId}`, JSON.stringify(next)); } catch {}
              return next;
            });
          }
          if (workNote && msgId) {
            setFailoverNotes(prev => {
              const next = { ...prev, [msgId]: String(workNote) };
              try { localStorage.setItem(`exco:msg-notes:${targetConvId}`, JSON.stringify(next)); } catch {}
              return next;
            });
          }
          const finalSteps: AgentStep[] = Array.isArray(workResult.steps) ? workResult.steps : [];
          setMessages(prev => [
            ...prev.filter(m => m.id !== tempUserId),
            workResult.userMessage,
            { ...workResult.assistantMessage, steps: finalSteps },
          ]);
          setLiveSteps([]);
        }
        chatFolders.forEach(f => {
          void loadFileTree(f.path);
        });
        window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
        loadModelsAndUsage(activeKey?.id);
        return;
      }

      const result = await window.exco.chat.sendMessage({
        conversationId: targetConvId,
        content: effectiveContent,
        attachments: attachmentsPayload,
        providerId,
        keyId: activeKey?.id,
        modelId: selectedModel === 'category-best' ? undefined : selectedModel,
        preferredFailover,
        workflowMode,
        skillContext: buildActiveSkillContext(effectiveContent),
      });

      if (
        result?.aborted ||
        activeRequestTokenRef.current !== reqToken ||
        deletedConversationsRef.current.has(targetConvId) ||
        activeConversationIdRef.current !== targetConvId
      ) {
        return;
      }

      const failoverNote = (result as any)?.failoverNote || pendingFailoverNoteRef.current;
      const errorsFaced = Array.isArray((result as any)?.errorsFaced) ? (result as any).errorsFaced : [];
      pendingFailoverNoteRef.current = null;
      if (failoverNote && result.assistantMessage?.id) {
        setFailoverNotes(prev => {
          const next = { ...prev, [result.assistantMessage.id]: String(failoverNote) };
          try { localStorage.setItem(`exco:msg-notes:${targetConvId}`, JSON.stringify(next)); } catch {}
          return next;
        });
      }
      if (errorsFaced.length > 0 && result.assistantMessage?.id) {
        setErrorsFacedByMsgId(prev => {
          const next = { ...prev, [result.assistantMessage.id]: errorsFaced };
          try { localStorage.setItem(`exco:msg-errors:${targetConvId}`, JSON.stringify(next)); } catch {}
          return next;
        });
      }

      setMessages(prev => [
        ...prev.filter(m => m.id !== tempUserId),
        result.userMessage,
        result.assistantMessage,
      ]);
      window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
      loadModelsAndUsage(activeKey?.id);
    } catch (error) {
      if (
        activeRequestTokenRef.current !== reqToken ||
        (targetConvId && deletedConversationsRef.current.has(targetConvId))
      ) {
        return;
      }
      console.error('Failed to send message:', error);
      setMessages(prev => [
        ...prev.filter(m => m.id !== tempUserId),
        optimisticUserMsg,
        {
          id: `error-${Date.now()}`,
          conversationId: targetConvId || conversationId || 'new',
          role: 'assistant',
          content: `Error: ${error instanceof Error ? error.message : 'Failed to send message'}`,
          createdAt: Date.now(),
          status: 'error',
        },
      ]);
    } finally {
      if (activeRequestTokenRef.current === reqToken) {
        setLoading(false);
        setStreamingContent('');
        setLiveRoutingStatus('');
        setLiveSteps([]);
      }
    }
  };

  const handleStreamMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading || streaming) return;

    const content = input.trim();
    setInput('');
    setStreaming(true);

    // Add user message immediately
    const userMsg: Message = {
      id: `user-${Date.now()}`,
      conversationId: conversationId || 'new',
      role: 'user',
      content,
      createdAt: Date.now(),
      status: 'complete',
    };
    setMessages(prev => [...prev, userMsg]);

    const activeKey = apiKeys.find((k: any) => k.id === selectedKeyId) || apiKeys[0];
    const modelId = 'default';

    // Add placeholder assistant message
    const assistantMsg: Message = {
      id: `assistant-${Date.now()}`,
      conversationId: conversationId || 'new',
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      modelId,
      providerId: activeKey?.providerId || 'default',
      status: 'streaming',
    };
    setMessages(prev => [...prev, assistantMsg]);

    try {
      if (!conversationId) {
        const newConv = await window.exco.chat.createConversation({
          title: content.slice(0, 50),
          modelId,
          providerId: activeKey?.providerId || 'default',
        });
        navigate(`/chat/${newConv.id}`, { replace: true });
        assistantMsg.conversationId = newConv.id;
        userMsg.conversationId = newConv.id;
        setConversations(prev => [newConv, ...prev]);
      }

      // Stream response
      const stream = await window.exco.chat.streamMessage({
        conversationId: conversationId || assistantMsg.conversationId,
        content,
        modelId,
      });

      let fullContent = '';
      for await (const chunk of stream) {
        if (chunk.type === 'content' && chunk.content) {
          fullContent += chunk.content;
          setMessages(prev => prev.map(msg =>
            msg.id === assistantMsg.id ? { ...msg, content: fullContent } : msg
          ));
        } else if (chunk.type === 'done') {
          setMessages(prev => prev.map(msg =>
            msg.id === assistantMsg.id ? { ...msg, status: 'complete', content: fullContent } : msg
          ));
          break;
        } else if (chunk.type === 'error') {
          setMessages(prev => prev.map(msg =>
            msg.id === assistantMsg.id ? { ...msg, status: 'error', content: chunk.error || 'Stream error' } : msg
          ));
          break;
        }
      }
    } catch (error) {
      console.error('Stream error:', error);
      setMessages(prev => prev.map(msg =>
        msg.id === assistantMsg.id ? { ...msg, status: 'error', content: `Error: ${error instanceof Error ? error.message : 'Stream failed'}` } : msg
      ));
    } finally {
      setStreaming(false);
    }
  };

  const persistVersions = (
    convId: string,
    versions: typeof messageVersions,
    activeIdx: Record<string, number>
  ) => {
    try {
      localStorage.setItem(
        `exco:msg-versions:${convId}`,
        JSON.stringify({ versions, activeIndex: activeIdx })
      );
    } catch {}
  };

  const handleSwitchMessageVersion = (messageId: string, delta: number) => {
    const versions = messageVersions[messageId];
    if (!versions || versions.length < 2) return;
    const currentIdx = activeVersionIndex[messageId] ?? versions.length - 1;
    const nextIdx = Math.max(0, Math.min(versions.length - 1, currentIdx + delta));
    if (nextIdx === currentIdx) return;

    const targetVer = versions[nextIdx];
    const nextActiveIdx = { ...activeVersionIndex, [messageId]: nextIdx };
    setActiveVersionIndex(nextActiveIdx);
    if (conversationId) {
      persistVersions(conversationId, messageVersions, nextActiveIdx);
    }
    setMessages(prev =>
      prev.map(m => {
        if (m.id === messageId) {
          return {
            ...m,
            content: targetVer.content,
            status: targetVer.status,
            modelId: targetVer.modelId,
            providerId: targetVer.providerId,
            tokens: targetVer.tokens,
          };
        }
        if (targetVer.userMessageId && m.id === targetVer.userMessageId && targetVer.userContent !== undefined) {
          return {
            ...m,
            content: targetVer.userContent,
          };
        }
        return m;
      })
    );
    if (targetVer.failoverNote) {
      setFailoverNotes(prev => ({ ...prev, [messageId]: targetVer.failoverNote! }));
    } else {
      setFailoverNotes(prev => {
        const copy = { ...prev };
        delete copy[messageId];
        return copy;
      });
    }
    if (targetVer.errorsFaced && targetVer.errorsFaced.length > 0) {
      setErrorsFacedByMsgId(prev => ({ ...prev, [messageId]: targetVer.errorsFaced! }));
    } else {
      setErrorsFacedByMsgId(prev => {
        const copy = { ...prev };
        delete copy[messageId];
        return copy;
      });
    }
  };

  const handleEditAndResend = async (userMsgId: string, editedText: string) => {
    const trimmed = editedText.trim();
    if (!conversationId || !trimmed || loading || streaming) return;
    const uIdx = messages.findIndex(m => m.id === userMsgId);
    if (uIdx === -1) return;
    const userMsg = messages[uIdx];

    let assistantMsg: Message | null = null;
    for (let i = uIdx + 1; i < messages.length; i++) {
      if (messages[i].role === 'assistant') {
        assistantMsg = messages[i];
        break;
      }
      if (messages[i].role === 'user') break;
    }

    setEditingUserMessageId(null);
    setEditingUserText('');

    if (!assistantMsg) {
      setMessages(prev => prev.map(m => (m.id === userMsgId ? { ...m, content: trimmed } : m)));
      return;
    }

    const messageId = assistantMsg.id;
    const existingVersions = (
      messageVersions[messageId] || [
        {
          content: assistantMsg.content,
          status: assistantMsg.status,
          modelId: assistantMsg.modelId,
          providerId: assistantMsg.providerId,
          tokens: assistantMsg.tokens,
          failoverNote: failoverNotes[messageId],
          errorsFaced: errorsFacedByMsgId[messageId],
          userContent: userMsg.content,
          userMessageId: userMsg.id,
          createdAt: assistantMsg.createdAt || Date.now(),
        },
      ]
    ).map(v => ({
      ...v,
      userContent: v.userContent !== undefined ? v.userContent : userMsg.content,
      userMessageId: v.userMessageId || userMsg.id,
    }));

    const reqToken = ++activeRequestTokenRef.current;
    const activeKey = apiKeys.find((k: any) => k.id === selectedKeyId) || apiKeys[0];
    const targetModelId = selectedModel === 'category-best' ? undefined : selectedModel;

    setLoading(true);
    setStreamingContent('');
    setLiveRoutingStatus('Sending edited prompt...');
    setMessages(prev =>
      prev.map(m => {
        if (m.id === userMsgId) return { ...m, content: trimmed };
        if (m.id === messageId) return { ...m, content: '', status: 'streaming' as const };
        return m;
      })
    );

    try {
      let newAssistant: Message | null = null;
      let newFailoverNote: string | undefined;
      let newErrorsFaced: string[] = [];

      if (chatFolders.length > 0) {
        const runId = `work-edit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        activeWorkRunIdRef.current = runId;
        setLiveSteps([]);
        const workResult = await window.exco.work.runAgent({
          runId,
          conversationId,
          workspacePath: chatFolders[0].path,
          workspacePaths: chatFolders.map(f => f.path),
          prompt: trimmed,
          keyId: activeKey?.id,
          modelId: targetModelId,
          providerId: activeKey?.providerId,
          preferredFailover: true,
          workflowMode,
          accessLevel,
          skillContext: buildActiveSkillContext(trimmed),
          skipUserMessage: true,
          replaceAssistantMessageId: messageId,
        });
        if (activeRequestTokenRef.current !== reqToken) return;
        newAssistant = workResult?.assistantMessage || null;
        newFailoverNote = (workResult as any)?.failoverNote;
        newErrorsFaced = Array.isArray((workResult as any)?.errorsFaced) ? (workResult as any).errorsFaced : [];
      } else {
        const result = await window.exco.chat.sendMessage({
          conversationId,
          content: trimmed,
          providerId: activeKey?.providerId || 'custom',
          keyId: activeKey?.id,
          modelId: targetModelId,
          preferredFailover: true,
          workflowMode,
          skillContext: buildActiveSkillContext(trimmed),
          skipUserMessage: true,
          replaceAssistantMessageId: messageId,
        });
        if (activeRequestTokenRef.current !== reqToken || result?.aborted) return;
        newAssistant = result?.assistantMessage || null;
        newFailoverNote = (result as any)?.failoverNote || pendingFailoverNoteRef.current || undefined;
        newErrorsFaced = Array.isArray((result as any)?.errorsFaced) ? (result as any).errorsFaced : [];
        pendingFailoverNoteRef.current = null;
      }

      if (newAssistant) {
        const nextVersion = {
          content: newAssistant.content,
          status: newAssistant.status,
          modelId: newAssistant.modelId,
          providerId: newAssistant.providerId,
          tokens: newAssistant.tokens,
          failoverNote: newFailoverNote,
          errorsFaced: newErrorsFaced,
          userContent: trimmed,
          userMessageId: userMsg.id,
          createdAt: Date.now(),
        };
        const updatedVersionsList = [...existingVersions, nextVersion];
        const nextVersionsMap = { ...messageVersions, [messageId]: updatedVersionsList };
        const nextActiveMap = { ...activeVersionIndex, [messageId]: updatedVersionsList.length - 1 };
        setMessageVersions(nextVersionsMap);
        setActiveVersionIndex(nextActiveMap);
        persistVersions(conversationId, nextVersionsMap, nextActiveMap);

        setMessages(prev =>
          prev.map(msg =>
            msg.id === messageId
              ? {
                  ...msg,
                  content: newAssistant!.content,
                  status: newAssistant!.status,
                  modelId: newAssistant!.modelId,
                  providerId: newAssistant!.providerId,
                  tokens: newAssistant!.tokens,
                }
              : msg
          )
        );
      }
    } catch (error) {
      if (activeRequestTokenRef.current !== reqToken) return;
      const errText = error instanceof Error ? error.message : 'Failed to send edited prompt';
      const errVersion = {
        content: `Error generating response: ${errText}`,
        status: 'error' as const,
        modelId: assistantMsg.modelId,
        providerId: assistantMsg.providerId,
        userContent: trimmed,
        userMessageId: userMsg.id,
        createdAt: Date.now(),
      };
      const updatedVersionsList = [...existingVersions, errVersion];
      const nextVersionsMap = { ...messageVersions, [messageId]: updatedVersionsList };
      const nextActiveMap = { ...activeVersionIndex, [messageId]: updatedVersionsList.length - 1 };
      setMessageVersions(nextVersionsMap);
      setActiveVersionIndex(nextActiveMap);
      persistVersions(conversationId, nextVersionsMap, nextActiveMap);
      setMessages(prev =>
        prev.map(msg => (msg.id === messageId ? { ...msg, content: errVersion.content, status: 'error' as const } : msg))
      );
    } finally {
      if (activeRequestTokenRef.current === reqToken) {
        setLoading(false);
        setStreamingContent('');
        setLiveRoutingStatus('');
      }
    }
  };

  const handleRegenerate = async (messageId: string) => {
    if (!conversationId || loading || streaming) return;
    const msgIndex = messages.findIndex(m => m.id === messageId);
    if (msgIndex === -1) return;

    const targetMsg = messages[msgIndex];
    let userMsg: Message | null = null;
    for (let i = msgIndex - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userMsg = messages[i];
        break;
      }
    }
    if (!userMsg) return;

    // Snapshot current version before regenerating so user can compare with Back/Forward (< / >)
    const existingVersions = messageVersions[messageId] || [
      {
        content: targetMsg.content,
        status: targetMsg.status,
        modelId: targetMsg.modelId,
        providerId: targetMsg.providerId,
        tokens: targetMsg.tokens,
        failoverNote: failoverNotes[messageId],
        errorsFaced: errorsFacedByMsgId[messageId],
        createdAt: targetMsg.createdAt || Date.now(),
      },
    ];

    const reqToken = ++activeRequestTokenRef.current;
    const activeKey = apiKeys.find((k: any) => k.id === selectedKeyId) || apiKeys[0];
    // Try the same model once first; if it fails, backend automatically fails over to another model/key
    const sameModelId =
      targetMsg.modelId &&
      targetMsg.modelId !== 'No API Key' &&
      targetMsg.modelId !== 'auto' &&
      targetMsg.modelId !== 'default'
        ? targetMsg.modelId
        : selectedModel === 'category-best'
        ? undefined
        : selectedModel;

    setLoading(true);
    setStreamingContent('');
    setLiveRoutingStatus(
      sameModelId
        ? `Retrying ${sameModelId} (auto-failover ready)...`
        : 'Retrying with best available model...'
    );
    setMessages(prev =>
      prev.map(msg =>
        msg.id === messageId ? { ...msg, content: '', status: 'streaming' as const } : msg
      )
    );

    try {
      const promptContent = userMsg.content;
      let newAssistant: Message | null = null;
      let newFailoverNote: string | undefined;
      let newErrorsFaced: string[] = [];

      if (chatFolders.length > 0) {
        const runId = `work-retry-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        activeWorkRunIdRef.current = runId;
        setLiveSteps([]);
        const workResult = await window.exco.work.runAgent({
          runId,
          conversationId,
          workspacePath: chatFolders[0].path,
          workspacePaths: chatFolders.map(f => f.path),
          prompt: promptContent,
          keyId: activeKey?.id,
          modelId: sameModelId,
          providerId: targetMsg.providerId || activeKey?.providerId,
          preferredFailover: true,
          workflowMode,
          accessLevel,
          skillContext: buildActiveSkillContext(typeof promptContent === 'string' ? promptContent : ''),
          skipUserMessage: true,
          replaceAssistantMessageId: messageId,
          isRetry: true,
        });
        if (activeRequestTokenRef.current !== reqToken) return;
        newAssistant = workResult?.assistantMessage || null;
        newFailoverNote = (workResult as any)?.failoverNote;
        newErrorsFaced = Array.isArray((workResult as any)?.errorsFaced) ? (workResult as any).errorsFaced : [];
      } else {
        const result = await window.exco.chat.sendMessage({
          conversationId,
          content: promptContent,
          providerId: targetMsg.providerId || activeKey?.providerId || 'custom',
          keyId: activeKey?.id,
          modelId: sameModelId,
          preferredFailover: true,
          workflowMode,
          skillContext: buildActiveSkillContext(typeof promptContent === 'string' ? promptContent : ''),
          skipUserMessage: true,
          replaceAssistantMessageId: messageId,
          isRetry: true,
        });
        if (activeRequestTokenRef.current !== reqToken || result?.aborted) return;
        newAssistant = result?.assistantMessage || null;
        newFailoverNote = (result as any)?.failoverNote || pendingFailoverNoteRef.current || undefined;
        newErrorsFaced = Array.isArray((result as any)?.errorsFaced) ? (result as any).errorsFaced : [];
        pendingFailoverNoteRef.current = null;
      }

      if (newAssistant) {
        const nextVersion = {
          content: newAssistant.content,
          status: newAssistant.status,
          modelId: newAssistant.modelId,
          providerId: newAssistant.providerId,
          tokens: newAssistant.tokens,
          failoverNote: newFailoverNote,
          errorsFaced: newErrorsFaced,
          createdAt: Date.now(),
        };
        const updatedVersionsList = [...existingVersions, nextVersion];
        const nextVersionsMap = { ...messageVersions, [messageId]: updatedVersionsList };
        const nextActiveMap = { ...activeVersionIndex, [messageId]: updatedVersionsList.length - 1 };
        setMessageVersions(nextVersionsMap);
        setActiveVersionIndex(nextActiveMap);
        persistVersions(conversationId, nextVersionsMap, nextActiveMap);

        if (newFailoverNote) {
          setFailoverNotes(prev => {
            const next = { ...prev, [messageId]: newFailoverNote! };
            try { localStorage.setItem(`exco:msg-notes:${conversationId}`, JSON.stringify(next)); } catch {}
            return next;
          });
        } else {
          setFailoverNotes(prev => {
            const copy = { ...prev };
            delete copy[messageId];
            return copy;
          });
        }
        if (newErrorsFaced.length > 0) {
          setErrorsFacedByMsgId(prev => {
            const next = { ...prev, [messageId]: newErrorsFaced };
            try { localStorage.setItem(`exco:msg-errors:${conversationId}`, JSON.stringify(next)); } catch {}
            return next;
          });
        } else {
          setErrorsFacedByMsgId(prev => {
            const copy = { ...prev };
            delete copy[messageId];
            return copy;
          });
        }

        setMessages(prev =>
          prev.map(msg =>
            msg.id === messageId
              ? {
                  ...msg,
                  content: newAssistant!.content,
                  status: newAssistant!.status,
                  modelId: newAssistant!.modelId,
                  providerId: newAssistant!.providerId,
                  tokens: newAssistant!.tokens,
                }
              : msg
          )
        );
      }
      loadModelsAndUsage(activeKey?.id);
    } catch (error) {
      if (activeRequestTokenRef.current !== reqToken) return;
      console.error('Regenerate error:', error);
      const errText = error instanceof Error ? error.message : 'Failed to regenerate response';
      const errVersion = {
        content: `Error: ${errText}`,
        status: 'error' as const,
        modelId: targetMsg.modelId,
        providerId: targetMsg.providerId,
        errorsFaced: [errText],
        createdAt: Date.now(),
      };
      const updatedVersionsList = [...existingVersions, errVersion];
      const nextVersionsMap = { ...messageVersions, [messageId]: updatedVersionsList };
      const nextActiveMap = { ...activeVersionIndex, [messageId]: updatedVersionsList.length - 1 };
      setMessageVersions(nextVersionsMap);
      setActiveVersionIndex(nextActiveMap);
      persistVersions(conversationId, nextVersionsMap, nextActiveMap);
      setErrorsFacedByMsgId(prev => ({ ...prev, [messageId]: [errText] }));
      setMessages(prev =>
        prev.map(msg =>
          msg.id === messageId ? { ...msg, content: errVersion.content, status: 'error' as const } : msg
        )
      );
    } finally {
      if (activeRequestTokenRef.current === reqToken) {
        setLoading(false);
        setStreamingContent('');
        setLiveRoutingStatus('');
        setLiveSteps([]);
      }
    }
  };

  const handleNewConversation = async () => {
    const activeKey = apiKeys.find((k: any) => k.id === selectedKeyId) || apiKeys[0];
    const newConv = await window.exco.chat.createConversation({
      title: 'New Conversation',
      modelId: 'default',
      providerId: activeKey?.providerId || 'default',
    });
    navigate(`/chat/${newConv.id}`, { replace: true });
    setConversations(prev => [newConv, ...prev]);
    setMessages([]);
  };

  const handleDeleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('exco:conversation-deleted', { detail: { id } }));
    setConversations(prev => prev.filter(c => c.id !== id));
    if (conversationId === id) {
      navigate('/chat', { replace: true });
    }
    await window.exco.chat.cancelStream(id).catch(() => {});
    await window.exco.chat.deleteConversation(id);
    window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
  };

  const handleArchiveConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await window.exco.chat.archiveConversation(id);
    setConversations(prev => prev.map(c => c.id === id ? { ...c, archivedAt: Date.now() } : c));
    if (conversationId === id) {
      navigate('/chat', { replace: true });
    }
  };

  const handleDecision = async (stepId: string, decision: 'allow-once' | 'allow-run' | 'deny') => {
    const runId = activeWorkRunIdRef.current;
    if (!runId || !window.exco.work?.approveAction) return;
    await window.exco.work.approveAction({ runId, stepId, decision });
  };

  const renderAgentStepsList = (steps?: AgentStep[], isLiveTurn = false) => {
    if (!steps || steps.length === 0) return null;
    return (
      <div className="space-y-2 my-3">
        {steps.map(step => {
          const isOpen = Boolean(expandedSteps[step.id]) || step.status === 'pending-approval';
          const targetDesc =
            step.tool === 'run_command'
              ? step.args?.command
              : step.args?.path || step.args?.pattern || step.args?.dir || '.';

          const toolIcon =
            step.tool === 'run_command' ? (
              <Terminal className="w-3.5 h-3.5 text-amber-400" />
            ) : step.tool === 'write_file' || step.tool === 'edit_file' ? (
              <Edit3 className="w-3.5 h-3.5 text-emerald-400" />
            ) : step.tool === 'delete_file' ? (
              <Trash2 className="w-3.5 h-3.5 text-red-400" />
            ) : step.tool === 'search_files' ? (
              <Search className="w-3.5 h-3.5 text-sky-400" />
            ) : step.tool === 'list_dir' ? (
              <FolderTree className="w-3.5 h-3.5 text-purple-400" />
            ) : (
              <FileText className="w-3.5 h-3.5 text-sky-400" />
            );

          return (
            <div
              key={step.id}
              className={cn(
                'rounded-xl border text-xs overflow-hidden transition-colors',
                step.status === 'pending-approval'
                  ? 'border-amber-500/50 bg-amber-500/10'
                  : step.status === 'denied' || step.status === 'error'
                  ? 'border-red-500/35 bg-red-500/5'
                  : 'border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))]/80'
              )}
            >
              <button
                type="button"
                onClick={() => setExpandedSteps(prev => ({ ...prev, [step.id]: !prev[step.id] }))}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[rgb(var(--color-surface-hover))]/60 whitespace-normal"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {toolIcon}
                  <span className="font-mono font-semibold text-[rgb(var(--color-foreground))]">{step.tool}</span>
                  {step.major && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-semibold uppercase">
                      Major
                    </span>
                  )}
                  <span className="text-[rgb(var(--color-foreground-muted))] truncate font-mono">{String(targetDesc || '')}</span>
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {step.status === 'running' && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />}
                  {step.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                  {(step.status === 'denied' || step.status === 'error') && <XCircle className="w-3.5 h-3.5 text-red-400" />}
                  {step.status === 'pending-approval' && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                      Needs Approval
                    </span>
                  )}
                  <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', isOpen && 'rotate-180')} />
                </div>
              </button>

              {isOpen && (
                <div className="px-3 pb-2.5 pt-1 border-t border-[rgb(var(--color-border))] space-y-2">
                  {step.thought && (
                    <p className="text-[11px] text-[rgb(var(--color-foreground-muted))] italic">{step.thought}</p>
                  )}

                  {step.status === 'pending-approval' && isLiveTurn && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleDecision(step.id, 'allow-once')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap flex-shrink-0"
                      >
                        <Play className="w-3 h-3" />
                        <span>Approve Action</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision(step.id, 'allow-run')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[rgb(var(--color-primary))] hover:bg-[rgb(var(--color-primary-hover))] text-white text-xs font-semibold whitespace-nowrap flex-shrink-0"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>Allow All This Run</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision(step.id, 'deny')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/10 text-xs font-semibold whitespace-nowrap flex-shrink-0"
                      >
                        <X className="w-3 h-3" />
                        <span>Deny</span>
                      </button>
                    </div>
                  )}

                  {step.output && (
                    <pre className="p-2 rounded bg-[rgb(var(--color-code-bg))] text-[11px] font-mono overflow-x-auto max-h-48 whitespace-pre-wrap">
                      {step.output}
                    </pre>
                  )}
                  {step.error && (
                    <pre className="p-2 rounded bg-red-500/10 text-red-400 text-[11px] font-mono overflow-x-auto max-h-36 whitespace-pre-wrap">
                      {step.error}
                    </pre>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderMessageContent = (content: string | any[]) => {
    if (typeof content === 'string') {
      const cleaned = stripLeakedReasoning(content);
      return <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(marked.parse(cleaned) as string) }} className="prose prose-slate dark:prose-invert max-w-none" />;
    }
    return (
      <div className="space-y-2">
        {content.map((part, i) => (
          <div key={i} className="prose prose-slate dark:prose-invert max-w-none">
            {part.type === 'text' && part.text && <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(marked.parse(stripLeakedReasoning(part.text)) as string) }} />}
            {part.type === 'image' && part.imageUrl && (
              <img src={part.imageUrl} alt="Attachment" className="max-w-full h-auto rounded-lg" />
            )}
            {part.type === 'file' && part.fileData && (
              <div className="flex items-center gap-2 p-2 bg-[rgb(var(--color-surface-hover))] rounded-lg">
                <span className="font-mono text-sm">{part.fileData.name}</span>
                <span className="text-xs text-[rgb(var(--color-foreground-muted))]">{part.fileData.size} bytes</span>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  const extractPlainText = (content: string | any[]): string => {
    if (typeof content === 'string') return stripLeakedReasoning(content);
    if (Array.isArray(content)) {
      return content
        .map(p => (p?.type === 'text' ? stripLeakedReasoning(p.text || '') : p?.fileData?.name ? `[File: ${p.fileData.name}]` : ''))
        .filter(Boolean)
        .join('\n');
    }
    return String(content ?? '');
  };

  const handleCopyMessage = (id: string, content: string | any[]) => {
    const text = extractPlainText(content);
    window.exco?.app?.copyToClipboard?.(text);
    navigator.clipboard?.writeText?.(text).catch(() => {});
    setCopiedMessageId(id);
    setTimeout(() => {
      setCopiedMessageId(prev => (prev === id ? null : prev));
    }, 1500);
  };

  const {
    mainCanvas,
    composer,
    userBubble,
    assistantBubble,
    modelSelector,
    modalSurface,
  } = useThemeStore(state => state.segments);
  const globalFilter = useThemeStore(state => state.globalFilter);
  const getCategoryRankedModels = useCallback(
    (category: ModelCategory) => {
      return availableModels
        .filter((m: any) => m && m.id && m.id !== 'auto')
        .map((m: any) => {
          const bench = computeModelBenchmarks(m);
          const resolvedCategory = m.category || bench.category || classifyModelCategory(m);
          const catScore =
            m.categoryScores?.[category] ??
            scoreModelForWorkflowCategory(bench.scores, bench.overallScore, category);
          const overallScore = m.overallScore ?? bench.overallScore;
          return {
            ...m,
            category: resolvedCategory,
            overallScore,
            catScore,
          };
        })
        .filter((m: any) => m.category === category)
        .sort((a: any, b: any) => (b.catScore - a.catScore) || (b.overallScore - a.overallScore));
    },
    [availableModels]
  );

  const activeWorkflowLabel = workflowMode
    ? WORKFLOW_CATEGORIES.find(w => w.id === workflowMode)?.label || 'Standard'
    : 'Select Mode';

  const activeCategoryTopModel = workflowMode ? getCategoryRankedModels(workflowMode)[0] : undefined;

  const hasActiveWallpaper =
    Boolean(globalFilter.bgImageMode === 'auto' ? globalFilter.autoWallpaperUrl : globalFilter.bgImage) &&
    (globalFilter.bgImageOpacity ?? 0) > 0.005;

  return (
    <div
      className={cn(
        'relative h-full flex flex-col overflow-hidden',
        mainCanvas?.bg && !(hasActiveWallpaper && !mainCanvas?.bgImage) ? 'bg-[rgb(var(--color-background))]' : 'bg-transparent'
      )}
      style={{
        ...getSegmentStyle(mainCanvas),
        ...(hasActiveWallpaper && !mainCanvas?.bgImage ? { backgroundColor: 'transparent' } : {}),
      }}
      onDragOver={e => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={e => {
        e.preventDefault();
        setIsDraggingFile(false);
        if (e.dataTransfer?.files?.length) {
          handleFilesAdded(e.dataTransfer.files);
        }
      }}
    >
      {(mainCanvas?.grain > 0.005 || mainCanvas?.tintOpacity > 0.005 || Boolean(mainCanvas?.bgImage)) && (
        <VisualOverlay
          grain={mainCanvas?.grain}
          tintColor={mainCanvas?.tintColor}
          tintOpacity={mainCanvas?.tintOpacity}
          bgImage={mainCanvas?.bgImage}
          bgImageOpacity={mainCanvas?.bgImageOpacity}
          bgImageBlur={mainCanvas?.bgImageBlur}
          bgImageFit={mainCanvas?.bgImageFit}
        />
      )}

      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-[300] bg-sky-500/15 border-2 border-dashed border-sky-400 flex items-center justify-center">
          <div className="px-5 py-3 rounded-2xl bg-[rgb(var(--color-surface))] border border-sky-400/50 shadow-2xl text-sm font-semibold text-[rgb(var(--color-foreground))]">
            Drop any file here to attach to chat
          </div>
        </div>
      )}

      {/* Centered AI Chat Messages (Matched to Work Mode width & spacing — zero duplicate top header) */}
      <div className="relative z-10 flex-1 overflow-y-auto px-4 md:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-6 min-h-full flex flex-col">
          {messages.length === 0 && !conversationId && (
            <div className="flex flex-col items-center justify-center flex-1 text-center my-auto pb-8">
              <div className="inline-flex items-center gap-2 mb-2">
                <h3 className="text-2xl font-semibold text-[rgb(var(--color-foreground))] tracking-tight">
                  What can I help with?
                </h3>
                <InfoTip
                  align="center"
                  title="EXCO Chat"
                  text="Connect an API key in Settings to start coding, reviewing, and brainstorming with EXCO. Drop or attach any file format below."
                />
              </div>
              <div className="mt-6 flex flex-wrap gap-2 justify-center">
                {['Explain a concept', 'Write code', 'Debug an issue', 'Review code'].map(suggestion => (
                  <button
                    key={suggestion}
                    onClick={() => { setInput(suggestion); textareaRef.current?.focus(); }}
                    className="px-4 py-2 text-xs font-medium border border-[rgb(var(--color-border))] rounded-full bg-[rgb(var(--color-surface))] text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))] transition-colors"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message) => {
            const voiceSession = parseVoiceSession(message.content);
            if (voiceSession) {
              return (
                <VoiceTranscriptCard
                  key={message.id}
                  session={voiceSession}
                  createdAt={message.createdAt}
                  bubbleStyle={getSegmentStyle(assistantBubble)}
                />
              );
            }

            if (message.role === 'system') {
              return (
                <div key={message.id} className="flex justify-center">
                  <div className="message-bubble system">
                    {renderMessageContent(message.content)}
                  </div>
                </div>
              );
            }

            if (message.role === 'user') {
              const uIdx = messages.findIndex(m => m.id === message.id);
              let pairedAssistantId: string | null = null;
              if (uIdx !== -1) {
                for (let j = uIdx + 1; j < messages.length; j++) {
                  if (messages[j].role === 'assistant') {
                    pairedAssistantId = messages[j].id;
                    break;
                  }
                  if (messages[j].role === 'user') break;
                }
              }
              const pairedVersions = pairedAssistantId ? messageVersions[pairedAssistantId] : undefined;
              const hasUserEditHistory = Boolean(
                pairedVersions && pairedVersions.length > 1 && pairedVersions.some(v => v.userContent !== undefined)
              );
              const isEditingThis = editingUserMessageId === message.id;

              return (
                <div key={message.id} className="group flex flex-col items-end">
                  <div
                    className={cn(
                      'relative overflow-hidden message-bubble user shadow-sm border border-transparent',
                      isEditingThis ? 'w-full max-w-[85%]' : 'max-w-[78%]'
                    )}
                    style={getSegmentStyle(userBubble)}
                  >
                    <VisualOverlay
                      grain={userBubble?.grain || 0}
                      tintColor={userBubble?.tintColor || ''}
                      tintOpacity={userBubble?.tintOpacity || 0}
                      bgImage={userBubble?.bgImage}
                      bgImageOpacity={userBubble?.bgImageOpacity}
                      bgImageBlur={userBubble?.bgImageBlur}
                      bgImageFit={userBubble?.bgImageFit}
                    />
                    <div className="relative z-10 message-content text-left">
                      {isEditingThis ? (
                        <div className="space-y-2">
                          <textarea
                            value={editingUserText}
                            onChange={e => setEditingUserText(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                void handleEditAndResend(message.id, editingUserText);
                              } else if (e.key === 'Escape') {
                                setEditingUserMessageId(null);
                                setEditingUserText('');
                              }
                            }}
                            rows={3}
                            autoFocus
                            className="w-full rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))] text-[rgb(var(--color-foreground))] px-3 py-2 text-sm resize-y"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUserMessageId(null);
                                setEditingUserText('');
                              }}
                              className="px-2.5 py-1 text-xs rounded-md border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={!editingUserText.trim() || loading || streaming}
                              onClick={() => void handleEditAndResend(message.id, editingUserText)}
                              className="px-3 py-1 text-xs font-semibold rounded-md bg-[rgb(var(--color-primary))] text-[rgb(var(--color-primary-foreground))] hover:bg-[rgb(var(--color-primary-hover))] disabled:opacity-50"
                            >
                              Save & Send
                            </button>
                          </div>
                        </div>
                      ) : (
                        renderMessageContent(message.content)
                      )}
                    </div>
                  </div>
                  <div
                    className={cn(
                      'flex items-center gap-1.5 mt-1 pr-2 transition-opacity',
                      hasUserEditHistory ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => handleCopyMessage(message.id, message.content)}
                      className="p-1 rounded hover:bg-[rgb(var(--color-surface-hover))] transition-colors text-[rgb(var(--color-foreground-muted))]"
                      title="Copy message"
                    >
                      {copiedMessageId === message.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    {!loading && !streaming && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingUserMessageId(message.id);
                          setEditingUserText(extractPlainText(message.content));
                        }}
                        className="p-1 rounded hover:bg-[rgb(var(--color-surface-hover))] transition-colors text-[rgb(var(--color-foreground-muted))]"
                        title="Edit message"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {hasUserEditHistory && pairedAssistantId && pairedVersions && (
                      <div className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))]/60 text-[11px] text-[rgb(var(--color-foreground-muted))]">
                        <button
                          type="button"
                          onClick={() => handleSwitchMessageVersion(pairedAssistantId!, -1)}
                          disabled={(activeVersionIndex[pairedAssistantId] ?? (pairedVersions.length - 1)) <= 0}
                          className="p-0.5 rounded hover:bg-[rgb(var(--color-surface-hover))] disabled:opacity-35 disabled:cursor-not-allowed"
                          title="Previous edit"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-1 font-mono text-[10px]">
                          {(activeVersionIndex[pairedAssistantId] ?? (pairedVersions.length - 1)) + 1} / {pairedVersions.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSwitchMessageVersion(pairedAssistantId!, 1)}
                          disabled={(activeVersionIndex[pairedAssistantId] ?? (pairedVersions.length - 1)) >= pairedVersions.length - 1}
                          className="p-0.5 rounded hover:bg-[rgb(var(--color-surface-hover))] disabled:opacity-35 disabled:cursor-not-allowed"
                          title="Next edit"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <span className="text-[11px] text-[rgb(var(--color-foreground-muted))]">
                      {formatRelativeTime(message.createdAt)}
                    </span>
                  </div>
                </div>
              );
            }

            return (
              <div key={message.id} className="group flex flex-col w-full">
                <div className="flex-1 min-w-0">
                  <div
                    className={cn(
                      'relative overflow-hidden message-bubble assistant',
                      message.status === 'streaming' && 'animate-pulse'
                    )}
                    style={getSegmentStyle(assistantBubble)}
                  >
                    <VisualOverlay
                      grain={assistantBubble?.grain || 0}
                      tintColor={assistantBubble?.tintColor || ''}
                      tintOpacity={assistantBubble?.tintOpacity || 0}
                      bgImage={assistantBubble?.bgImage}
                      bgImageOpacity={assistantBubble?.bgImageOpacity}
                      bgImageBlur={assistantBubble?.bgImageBlur}
                      bgImageFit={assistantBubble?.bgImageFit}
                    />
                    <div className="relative z-10 message-content">
                      {renderAgentStepsList(message.steps, false)}
                      {renderMessageContent(message.content)}
                    </div>

                    {message.status === 'error' && (
                      <div className="relative z-10 mt-2 text-sm text-[rgb(var(--color-error))]">
                        Failed to generate response. Try regenerating below.
                      </div>
                    )}
                  </div>

                  {/* Clean Action Row */}
                  <div className="flex items-center gap-2 mt-2 text-[rgb(var(--color-foreground-muted))]">
                    <button
                      type="button"
                      onClick={() => handleCopyMessage(message.id, message.content)}
                      className="p-1.5 rounded-md hover:bg-[rgb(var(--color-surface-hover))] hover:text-[rgb(var(--color-foreground))] transition-colors flex items-center gap-1 text-xs"
                      title="Copy response"
                    >
                      {copiedMessageId === message.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    {message.status !== 'streaming' && (
                      <button
                        type="button"
                        onClick={() => handleRegenerate(message.id)}
                        className={cn(
                          'p-1.5 rounded-md hover:bg-[rgb(var(--color-surface-hover))] hover:text-[rgb(var(--color-foreground))] transition-colors flex items-center gap-1 text-xs',
                          message.status === 'error' && 'text-[rgb(var(--color-error))] hover:bg-[rgb(var(--color-error))]/10'
                        )}
                        title={
                          message.status === 'error'
                            ? 'Retry same model once, then auto-switch on error'
                            : 'Retry same model once, then auto-switch if it fails'
                        }
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="text-[11px] font-medium">{message.status === 'error' ? 'Retry' : 'Reload'}</span>
                      </button>
                    )}
                    {(messageVersions[message.id]?.length || 0) > 1 && (
                      <div className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))]/60 text-[11px]">
                        <button
                          type="button"
                          onClick={() => handleSwitchMessageVersion(message.id, -1)}
                          disabled={(activeVersionIndex[message.id] ?? (messageVersions[message.id].length - 1)) <= 0}
                          className="p-0.5 rounded hover:bg-[rgb(var(--color-surface-hover))] disabled:opacity-35 disabled:cursor-not-allowed"
                          title="Previous response"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-1 font-mono text-[10px] text-[rgb(var(--color-foreground-muted))]">
                          {(activeVersionIndex[message.id] ?? (messageVersions[message.id].length - 1)) + 1} / {messageVersions[message.id].length}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSwitchMessageVersion(message.id, 1)}
                          disabled={
                            (activeVersionIndex[message.id] ?? (messageVersions[message.id].length - 1)) >=
                            messageVersions[message.id].length - 1
                          }
                          className="p-0.5 rounded hover:bg-[rgb(var(--color-surface-hover))] disabled:opacity-35 disabled:cursor-not-allowed"
                          title="Next response"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {(message.modelId || message.tokens) && (
                      <div className="relative inline-block" onPointerDown={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setOpenFailoverInfoId(null);
                            setOpenModelInfoId(prev => (prev === message.id ? null : message.id));
                          }}
                          className={cn(
                            'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors',
                            openModelInfoId === message.id
                              ? 'bg-[rgb(var(--color-primary))]/65 border-white/25 text-white'
                              : 'border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))]/60 text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))]'
                          )}
                          title="View model used for this response"
                        >
                          <Cpu className="w-3 h-3" />
                          <span>Model</span>
                          <ChevronDown className={cn('w-3 h-3 transition-transform', openModelInfoId === message.id && 'rotate-180')} />
                        </button>
                        {openModelInfoId === message.id && (
                          <div
                            onClick={e => e.stopPropagation()}
                            className="absolute left-0 top-full mt-1.5 z-40 min-w-[200px] px-3 py-2 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] shadow-2xl text-xs space-y-1 animate-scale-in"
                          >
                            {message.modelId && (
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-[11px] text-[rgb(var(--color-foreground-muted))]">Model</span>
                                <span className="font-mono font-semibold text-[rgb(var(--color-foreground))] truncate max-w-[200px]">
                                  {message.modelId}
                                </span>
                              </div>
                            )}
                            {message.tokens && (
                              <div className="flex items-center justify-between gap-3 text-[11px] text-[rgb(var(--color-foreground-muted))]">
                                <span>Tokens</span>
                                <span className="font-mono">
                                  {message.tokens.inputTokens} in · {message.tokens.outputTokens} out
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {(errorsFacedByMsgId[message.id]?.length > 0 || failoverNotes[message.id] || message.status === 'error') && (
                      <div className="relative inline-block" onPointerDown={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setOpenModelInfoId(null);
                            setOpenFailoverInfoId(prev => (prev === message.id ? null : message.id));
                          }}
                          className={cn(
                            'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors',
                            openFailoverInfoId === message.id
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                              : 'border-amber-400/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                          )}
                          title="Errors faced during this work"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          <span>Errors faced during this work</span>
                          {errorsFacedByMsgId[message.id]?.length > 0 && (
                            <span className="px-1 rounded-full bg-amber-500/25 text-[10px] font-mono">
                              {errorsFacedByMsgId[message.id].length}
                            </span>
                          )}
                          <ChevronDown className={cn('w-3 h-3 transition-transform', openFailoverInfoId === message.id && 'rotate-180')} />
                        </button>
                        {openFailoverInfoId === message.id && (
                          <div
                            onClick={e => e.stopPropagation()}
                            className="absolute left-0 top-full mt-1.5 z-40 w-[300px] sm:w-[360px] max-h-60 overflow-y-auto px-3 py-2.5 rounded-lg border border-amber-400/30 bg-[rgb(var(--color-surface))] shadow-2xl text-xs text-[rgb(var(--color-foreground))] animate-scale-in space-y-2"
                          >
                            <div className="flex items-center gap-1.5 font-semibold text-amber-400">
                              <Zap className="w-3.5 h-3.5" />
                              <span>Errors faced during this work</span>
                            </div>
                            {errorsFacedByMsgId[message.id]?.length > 0 ? (
                              <ul className="space-y-1.5 list-disc pl-4 text-[11px] leading-relaxed text-[rgb(var(--color-foreground-muted))] break-words">
                                {errorsFacedByMsgId[message.id].map((errItem, idx) => (
                                  <li key={idx}>{errItem}</li>
                                ))}
                              </ul>
                            ) : failoverNotes[message.id] ? (
                              <p className="text-[11px] leading-relaxed text-[rgb(var(--color-foreground-muted))] break-words">
                                {failoverNotes[message.id]
                                  .replace(/^>\s*⚡\s*\*\*Automatic Model Failover\*\*:\s*/i, '')
                                  .replace(/\*\*/g, '')
                                  .trim()}
                              </p>
                            ) : (
                              <p className="text-[11px] leading-relaxed text-[rgb(var(--color-error))] break-words">
                                {typeof message.content === 'string' ? message.content : 'Failed to generate response.'}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {(loading || streaming) && (
            <div className="flex flex-col w-full">
              <div className="flex-1 min-w-0 space-y-2">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full ui-translucent border border-[rgb(var(--color-border))] text-xs text-[rgb(var(--color-foreground-muted))]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 flex-shrink-0" />
                  <span className="truncate">{liveRoutingStatus || 'Preparing response...'}</span>
                </div>
                {renderAgentStepsList(liveSteps, true)}
                {streamingContent && (
                  <div
                    className="relative overflow-hidden message-bubble assistant"
                    style={getSegmentStyle(assistantBubble)}
                  >
                    <VisualOverlay
                      grain={assistantBubble?.grain || 0}
                      tintColor={assistantBubble?.tintColor || ''}
                      tintOpacity={assistantBubble?.tintOpacity || 0}
                      bgImage={assistantBubble?.bgImage}
                      bgImageOpacity={assistantBubble?.bgImageOpacity}
                      bgImageBlur={assistantBubble?.bgImageBlur}
                      bgImageFit={assistantBubble?.bgImageFit}
                    />
                    <div className="relative z-10 message-content">
                      {renderMessageContent(streamingContent)}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Live Bidirectional Voice Chat Pop-up (isolated from main chat until ended) */}
      {voiceChatActive && (
        <VoiceChatPopup
          conversationId={conversationId}
          selectedModel={selectedModel === 'category-best' ? 'auto' : selectedModel}
          selectedKeyId={selectedKeyId}
          preferredFailover={preferredFailover}
          workflowMode={workflowMode}
          onCancelEmpty={() => setVoiceChatActive(false)}
          onEndSession={async (payload: VoiceSessionPayload) => {
            try {
              const activeKey = apiKeys.find((k: any) => k.id === selectedKeyId) || apiKeys[0];
              const res = await window.exco.chat.saveVoiceSession({
                conversationId,
                payload,
                modelId: selectedModel === 'category-best' ? 'auto' : selectedModel,
                providerId: activeKey?.providerId || 'custom',
              });
              setVoiceChatActive(false);
              const targetVoiceConvId = res?.conversationId || conversationId;
              if (res?.conversation && !conversationId) {
                justCreatedConvIdRef.current = res.conversationId;
                activeConversationIdRef.current = res.conversationId;
                setConversations(prev => [res.conversation!, ...prev]);
                navigate(`/chat/${res.conversationId}`, { replace: true });
              }
              if (targetVoiceConvId && !isChatTitleCustom(targetVoiceConvId)) {
                const firstUtterance = (payload as any)?.turns?.find((t: any) => t?.text)?.text || '';
                const existingConv = conversations.find(c => c.id === targetVoiceConvId);
                const curTitle = (existingConv?.title || res?.conversation?.title || '').trim();
                if (firstUtterance && (!curTitle || curTitle === 'New Chat' || curTitle === 'New Conversation' || curTitle === 'Voice Chat')) {
                  const autoTitle = deriveDefaultChatTitle(firstUtterance, 'Voice Chat');
                  await window.exco.chat.updateConversation({ id: targetVoiceConvId, updates: { title: autoTitle } }).catch(() => {});
                  setConversations(prev => prev.map(c => (c.id === targetVoiceConvId ? { ...c, title: autoTitle } : c)));
                }
              }
              if (res?.message) {
                setMessages(prev => [...prev, res.message]);
              }
              window.dispatchEvent(new CustomEvent('exco:conversations-updated'));
            } catch (err) {
              console.error('Failed to save voice chat transcript:', err);
              setVoiceChatActive(false);
            }
          }}
        />
      )}

      {/* Centered Floating Pill Prompt Composer */}
      <div className="relative z-20 flex-shrink-0 px-4 md:px-8 pb-5 pt-2 bg-transparent">
        <div className="max-w-3xl mx-auto">
          {/* Select Folder & Access Controls Strip Right Above Chat Input */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <button
                type="button"
                data-tour="select-folder"
                onClick={handleSelectFolder}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))]/80 hover:bg-[rgb(var(--color-surface-hover))] text-xs font-medium whitespace-nowrap flex-shrink-0 transition-colors"
                title={
                  chatFolders.length > 0
                    ? `Attached folders: ${chatFolders.map(f => f.path).join(' | ')} — click to attach another folder`
                    : 'Select a folder to give this chat folder access & file tree'
                }
              >
                <FolderOpen className="w-3.5 h-3.5 text-[rgb(var(--color-accent-ink))]" />
                <span className="max-w-[180px] truncate">
                  {chatFolders.length > 1
                    ? `${chatFolders[0].name} (+${chatFolders.length - 1})`
                    : chatFolders.length === 1
                    ? chatFolders[0].name
                    : 'Select Folder'}
                </span>
              </button>

              {chatFolders.map(f => (
                <span
                  key={f.path}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[rgb(var(--color-surface))]/70 border border-[rgb(var(--color-border))] text-[11px] text-[rgb(var(--color-foreground-muted))]"
                  title={f.path}
                >
                  <span className="truncate max-w-[120px]">{f.name}</span>
                  {conversationId && (
                    <button
                      type="button"
                      onClick={() => setChatFolders(removeChatFolder(conversationId, f.path))}
                      className="p-0.5 rounded-full hover:bg-red-500/15 hover:text-red-400"
                      title={`Detach ${f.name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>

            {chatFolders.length > 0 && (
              <div className="relative" ref={accessMenuRef}>
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setShowAccessMenu(prev => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-sky-500/40 bg-sky-500/15 text-sky-400 transition-colors whitespace-nowrap flex-shrink-0"
                  title="Folder Access Level"
                >
                  <Shield className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>
                    {accessLevel === 'ask' ? 'Ask Every Time' : accessLevel === 'full-access' ? 'Turbo Folder' : 'Default'}
                  </span>
                  <ChevronDown className="w-3 h-3 opacity-75" />
                </button>
                {showAccessMenu && (
                  <div
                    className="absolute right-0 bottom-full mb-2 w-64 rounded-xl border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] shadow-2xl py-1.5 z-50 overflow-hidden animate-scale-in"
                    style={getSegmentStyle(modelSelector)}
                    onClick={e => e.stopPropagation()}
                  >
                    {(
                      [
                        { id: 'ask', label: 'Ask Every Time', icon: ShieldAlert },
                        { id: 'selected-folder', label: 'Default (Ask Major)', icon: Shield },
                        { id: 'full-access', label: 'Turbo (Folder Autonomous)', icon: ShieldCheck },
                      ] as const
                    ).map(tier => {
                      const Icon = tier.icon;
                      return (
                        <button
                          key={tier.id}
                          type="button"
                          onClick={() => {
                            setAccessLevel(tier.id);
                            localStorage.setItem('exco:access-limiter', tier.id);
                            setShowAccessMenu(false);
                          }}
                          className={cn(
                            'w-full px-3 py-2 text-left text-xs flex items-center gap-2 transition-colors',
                            accessLevel === tier.id
                              ? 'bg-[rgb(var(--color-primary))]/65 text-white font-semibold'
                              : 'text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))]'
                          )}
                        >
                          <Icon className="w-4 h-4 flex-shrink-0" />
                          <span className="truncate">{tier.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <form
            data-tour="composer-input"
            onSubmit={handleSendMessage}
            onClick={() => textareaRef.current?.focus()}
            className="relative rounded-3xl border border-[rgb(var(--color-border))] ui-translucent shadow-xl px-4 py-3 transition-all focus-within:border-[rgb(var(--color-primary))]"
            style={getSegmentStyle(composer)}
          >
            <VisualOverlay
              grain={composer?.grain || globalFilter.grain}
              tintColor={composer?.tintColor || globalFilter.tintColor || (globalFilter.preset === 'cyber-cyan' ? '#06b6d4' : '')}
              tintOpacity={composer?.tintOpacity || globalFilter.tintOpacity}
              bgImage={composer?.bgImage}
              bgImageOpacity={composer?.bgImageOpacity}
              bgImageBlur={composer?.bgImageBlur}
              bgImageFit={composer?.bgImageFit}
              className="rounded-3xl"
            />
            <div className="relative z-10">
            {/* Attached Files Chips (Supports Any Format) */}
            {attachedFiles.length > 0 && (
              <div className="flex flex-wrap gap-2 pb-2 mb-1.5 border-b border-[rgb(var(--color-border))]/50" onClick={e => e.stopPropagation()}>
                {attachedFiles.map(f => (
                  <div
                    key={f.id}
                    className="flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-xl bg-[rgb(var(--color-background))] border border-[rgb(var(--color-border))] text-xs max-w-[230px]"
                  >
                    {f.imageUrl ? (
                      <img src={f.imageUrl} alt={f.name} className="w-6 h-6 rounded object-cover flex-shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-sky-400 flex-shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-[rgb(var(--color-foreground))]">{f.name}</p>
                      <p className="text-[10px] text-[rgb(var(--color-foreground-muted))]">
                        {formatFileSize(f.size)} · {f.textContent ? 'text' : (f.mimeType.split('/')[1] || 'file')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedFiles(prev => prev.filter(item => item.id !== f.id))}
                      className="p-0.5 rounded hover:bg-[rgb(var(--color-surface-hover))] text-[rgb(var(--color-foreground-muted))] hover:text-red-400"
                      title="Remove attachment"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Voice Input Status / Error Banner */}
            {(isRecording || isTranscribing || voiceError) && (
              <div className="mb-1.5 flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg text-xs border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))]/80">
                <span className={cn(
                  isRecording ? 'text-red-400 font-medium' : isTranscribing ? 'text-sky-400 font-medium' : 'text-amber-400'
                )}>
                  {isRecording
                    ? 'Listening... Speak into your microphone, then click the Mic button to transcribe.'
                    : isTranscribing
                    ? 'Transcribing speech to text...'
                    : voiceError}
                </span>
                {voiceError && !isRecording && !isTranscribing && (
                  <button type="button" onClick={() => setVoiceError(null)} className="opacity-70 hover:opacity-100">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Auto-resizing Seamless Textarea */}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onPaste={e => {
                const items = Array.from(e.clipboardData?.files || []) as File[];
                if (items.length > 0) {
                  e.preventDefault();
                  handleFilesAdded(items);
                }
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage(e as any);
                }
              }}
              placeholder="Ask anything or attach any file..."
              rows={1}
              className="composer-textarea w-full px-1 pt-1 pb-2 text-[15px] text-[rgb(var(--color-foreground))] placeholder-[rgb(var(--color-foreground-muted))] resize-none"
              style={{ minHeight: '40px', maxHeight: '180px' }}
            />

            {/* Bottom Actions Bar */}
            <div className="flex items-center justify-between pt-1">
              {/* Left Actions: + and API Key Selector Pill */}
              <div className="flex items-center gap-1.5 relative">
                {/* Universal Multi-Format File Attachment Button */}
                <input
                  type="file"
                  multiple
                  ref={fileInputRef}
                  className="hidden"
                  onChange={e => {
                    if (e.target.files?.length) {
                      handleFilesAdded(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                  className="w-8 h-8 flex items-center justify-center rounded-full text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))] transition-colors"
                  title="Attach any file format (code, PDF, image, JSON, CSV, logs, etc.)"
                >
                  <Plus className="w-4 h-4" />
                </button>

                {/* Show Add API Key button ONLY when no keys exist; models are selected automatically */}
                {apiKeys.length === 0 && (
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('exco:open-sidebar-tool', { detail: { tool: 'api-keys' } }))}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium text-amber-500 dark:text-amber-400 hover:bg-amber-400/10 border border-amber-400/30 transition-colors whitespace-nowrap"
                  >
                    <span>⚠️ Add API Key</span>
                  </button>
                )}

                {/* Model Selector — optional override, does NOT disable auto-fallback */}
                {(apiKeys.length > 0 || availableModels.length > 0) && (
                  <div className="relative" ref={modelSelectorRef} data-tour="model-selector">
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        const nextOpen = !showModelSelector;
                        setShowModelSelector(nextOpen);
                        setShowKeySelector(false);
                        setShowModeSelector(false);
                        if (nextOpen) loadModelsAndUsage(selectedKeyId);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))] text-xs font-medium transition-colors whitespace-nowrap"
                    >
                      <Cpu className="w-3.5 h-3.5 text-sky-400" />
                      <span className="truncate max-w-[160px]">
                        {selectedModel === 'category-best'
                          ? (() => {
                              const nonAuto = availableModels.filter((m: any) => m && m.id && m.id !== 'auto');
                              const topAuto = [...nonAuto]
                                .map((m: any) => ({
                                  ...m,
                                  overallScore: m.overallScore ?? computeModelBenchmarks(m).overallScore,
                                }))
                                .sort((a: any, b: any) => compareModelsByRecencyAndScore(a, b))[0];
                              return topAuto ? `Auto: ${topAuto.name || topAuto.id}` : 'Auto';
                            })()
                          : availableModels.find((m: any) => m.id === selectedModel)?.name || selectedModel}
                      </span>
                      <ChevronDown className="w-3 h-3 opacity-60" />
                    </button>

                    {showModelSelector && (() => {
                      const nonAuto = availableModels.filter((m: any) => m && m.id && m.id !== 'auto');
                      const rankedModels = nonAuto
                        .map((m: any) => ({
                          ...m,
                          overallScore: m.overallScore ?? computeModelBenchmarks(m).overallScore,
                        }))
                        .sort((a: any, b: any) => compareModelsByRecencyAndScore(a, b))
                        .filter(
                          (m: any) =>
                            !modelSearchQuery ||
                            `${m.id} ${m.name} ${m.keyName || ''} ${m.providerDisplayName || ''}`
                              .toLowerCase()
                              .includes(modelSearchQuery.toLowerCase())
                        );
                      const topModel = rankedModels[0];
                      return (
                      <div
                        className="absolute left-0 bottom-full mb-2 w-[26rem] max-w-[92vw] bg-[rgb(var(--color-surface))] border border-[rgb(var(--color-border))] rounded-xl shadow-2xl py-2 z-50 animate-scale-in overflow-hidden"
                        style={getSegmentStyle(modelSelector)}
                        onClick={e => e.stopPropagation()}
                      >
                        <div className="px-3 pb-2 border-b border-[rgb(var(--color-border))] flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-[rgb(var(--color-foreground-muted))]">
                            Models ({rankedModels.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => loadModelsAndUsage()}
                            className="p-1 rounded hover:bg-[rgb(var(--color-surface-hover))]"
                            title="Refresh models"
                          >
                            <RefreshCw className={cn('w-3 h-3', loadingModels && 'animate-spin')} />
                          </button>
                        </div>

                        <div className="px-3 py-2 border-b border-[rgb(var(--color-border))]">
                          <input
                            type="text"
                            value={modelSearchQuery}
                            onChange={e => setModelSearchQuery(e.target.value)}
                            placeholder="Search models..."
                            className="w-full px-2.5 py-1 text-xs rounded-md bg-[rgb(var(--color-background))]"
                          />
                        </div>

                        <div className="max-h-64 overflow-y-auto p-1 space-y-0.5">
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              setSelectedModel('category-best');
                              localStorage.setItem('exco:chat:preferred-model', 'category-best');
                              setShowModelSelector(false);
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedModel('category-best');
                                localStorage.setItem('exco:chat:preferred-model', 'category-best');
                                setShowModelSelector(false);
                              }
                            }}
                            className={cn(
                              'w-full px-2.5 py-1.5 text-left text-xs rounded-lg flex items-center justify-between gap-2 cursor-pointer select-none transition-colors',
                              selectedModel === 'category-best'
                                ? 'bg-[rgb(var(--color-primary))] dark:bg-[rgb(var(--color-primary))]/65 text-[rgb(var(--color-primary-foreground))] font-semibold'
                                : 'hover:bg-[rgb(var(--color-surface-hover))]'
                            )}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Sparkles className="w-3 h-3 flex-shrink-0" />
                              <span className="truncate text-left">
                                Auto{topModel ? ` · ${topModel.name || topModel.id}` : ''}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono flex-shrink-0">
                              {topModel ? `${topModel.overallScore}/100` : 'Auto'}
                            </span>
                          </div>

                          {rankedModels.map((m: any) => {
                            const sourceTag = m.keyName || m.providerDisplayName || getProviderDisplayName(m.providerId);
                            return (
                              <button
                                key={`${m.keyId || m.providerId}:${m.id}`}
                                type="button"
                                onClick={() => {
                                  setSelectedModel(m.id);
                                  if (m.keyId) {
                                    setSelectedKeyId(m.keyId);
                                    localStorage.setItem('exco:chat:preferred-key-id', m.keyId);
                                  }
                                  localStorage.setItem('exco:chat:preferred-model', m.id);
                                  setShowModelSelector(false);
                                }}
                                className={cn(
                                  'w-full px-2.5 py-1.5 text-left text-xs rounded-lg flex items-center justify-between gap-2',
                                  selectedModel === m.id && (!m.keyId || m.keyId === selectedKeyId)
                                    ? 'bg-[rgb(var(--color-primary))] dark:bg-[rgb(var(--color-primary))]/65 text-[rgb(var(--color-primary-foreground))] font-semibold'
                                    : 'hover:bg-[rgb(var(--color-surface-hover))]'
                                )}
                                title={`${m.id} · ${sourceTag} · Score ${m.overallScore}/100`}
                              >
                                <span className="truncate flex items-center gap-1.5 min-w-0">
                                  <span className="truncate">{m.name || m.id}</span>
                                  <span className="px-1 py-0.2 rounded bg-sky-500/10 text-[9px] font-mono text-sky-400 flex-shrink-0">
                                    {m.overallScore}
                                  </span>
                                  {sourceTag && (
                                    <span className="px-1.5 py-0.2 rounded bg-[rgb(var(--color-surface-hover))] text-[9px] text-[rgb(var(--color-foreground-muted))] flex-shrink-0">
                                      {sourceTag}
                                    </span>
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="px-3 pt-1.5 border-t border-[rgb(var(--color-border))] flex items-center justify-between text-[11px]">
                          <span>Auto-failover on quota limit</span>
                          <button
                            type="button"
                            onClick={() => {
                              const next = !preferredFailover;
                              setPreferredFailover(next);
                              localStorage.setItem('exco:chat:preferred-failover', String(next));
                            }}
                            className={cn('px-2 py-0.5 rounded font-semibold', preferredFailover ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-500/15')}
                          >
                            {preferredFailover ? 'ON' : 'OFF'}
                          </button>
                        </div>
                      </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              {/* Right Actions: Mic, Live Voice, Submit Arrow Button */}
              <div className="flex items-center gap-2 relative">
                {/* Voice Input Button (Voice-to-Text) */}
                <button
                  type="button"
                  onClick={handleToggleVoiceInput}
                  disabled={isTranscribing || voiceChatActive}
                  className={cn(
                    'w-8 h-8 flex items-center justify-center rounded-full transition-colors',
                    isRecording
                      ? 'bg-red-500/20 text-red-400 animate-pulse ring-1 ring-red-400/50'
                      : isTranscribing
                      ? 'bg-sky-500/20 text-sky-400'
                      : 'text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))]'
                  )}
                  title={isRecording ? 'Stop recording and convert speech to text' : isTranscribing ? 'Transcribing audio...' : 'Voice input (speech to text)'}
                >
                  {isTranscribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                </button>

                {/* Live Voice Chat Button (Right next to Voice Input Button) */}
                <button
                  type="button"
                  data-tour="live-voice"
                  onClick={handleStartLiveVoiceChat}
                  className={cn(
                    'w-8 h-8 flex items-center justify-center rounded-full transition-colors',
                    voiceChatActive
                      ? 'bg-sky-500/20 text-sky-400 animate-pulse ring-1 ring-sky-400/50'
                      : 'text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))]'
                  )}
                  title={voiceChatActive ? 'Live voice chat active' : 'Start live voice chat'}
                >
                  <AudioLines className="w-4 h-4" />
                </button>

                {/* Send Button */}
                <button
                  type="submit"
                  disabled={(!input.trim() && attachedFiles.length === 0) || loading || streaming}
                  className={cn(
                    'w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200',
                    input.trim() || attachedFiles.length > 0
                      ? 'bg-[rgb(var(--color-primary))] dark:bg-[rgb(var(--color-primary))]/80 border border-slate-900/15 dark:border-white/25 text-[rgb(var(--color-primary-foreground))] hover:bg-[rgb(var(--color-primary-hover))]'
                      : 'bg-slate-200 border border-slate-300 text-slate-600 dark:bg-[rgb(var(--color-primary))]/50 dark:border-white/15 dark:text-white/85 cursor-not-allowed'
                  )}
                  title="Send message"
                >
                  {loading || streaming ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowUp className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export { ChatbotMode };
export default ChatbotMode;