// Auth state is handled globally via App.tsx -> Firebase onAuthStateChanged

import classes from './buildResume.module.css';
import MainResume from './mainResume.tsx';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { auth } from '../../firebase';
import { duplicateResume, getResume, loadOrCreateResume, MAX_RESUME_NAME_LENGTH, renameResume, saveResume } from './resumeRepository';
import {
  createEmptySectionItem,
  type ResumeDesignOverrides,
  type ResumeDocument,
  type ResumeSectionId,
  type ResumeSection,
  type SkillsSection,
  type SummarySection,
  sectionById,
} from './resumeModel';
import type { SerializedLayoutPlan } from './layout';
import { generateResumePdf } from './pdfService';
import ResumeEditorPopover, { type EditorSelection } from './resumeEditorPopover';
import { getTemplateAdapterSafe, listTemplates } from './templates';
import {
  Alert,
  Button,
  Card,
  Col,
  Flex,
  InputNumber,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Typography,
  message,
} from 'antd';
import {
  AppstoreOutlined,
  CloseOutlined,
  CopyOutlined,
  DragOutlined,
  DownloadOutlined,
  DownOutlined,
  FilePdfOutlined,
  EditOutlined,
  PlusOutlined,
  SaveOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  RobotOutlined,
  UpOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { startServerKeepAlive } from '../../services/serverKeepAlive.ts';
import {
  generateAIEdit,
  getAISettings,
  getAIUsage,
  testAIProvider,
  type AIEditResult,
  type AIProposal,
  type AIProvider,
  type AIUsage,
} from './aiService';

/** One sortable row in the Sections card. */
const SortableSectionRow = ({
  section,
  hideRegion,
  onToggle,
  onAddItem,
  onRegionChange,
}: {
  section: ResumeSection;
  hideRegion?: boolean;
  onToggle: () => void;
  onAddItem: () => void;
  onRegionChange: (column: 0 | 1) => void;
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: section.id });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    padding: '4px 0',
  };

  return (
    <Flex ref={setNodeRef} style={style} gap={8} align="center">
      <Button
        size="small"
        type="text"
        icon={<DragOutlined />}
        {...attributes}
        {...listeners}
        aria-label={`Drag ${section.name} to reorder`}
        style={{ cursor: 'grab', touchAction: 'none' }}
      />
      <Switch checked={section.enabled} onChange={onToggle} size="small" />
      <Typography.Text strong style={{ flex: 1, minWidth: 0 }}>
        {section.name}
        {!hideRegion && section.column === 1 ? ' (sidebar)' : ''}
      </Typography.Text>
      <Button size="small" icon={<PlusOutlined />} onClick={onAddItem} aria-label={`Add item to ${section.name}`} />
      {!hideRegion && (
        <Select
          value={section.column}
          style={{ width: 98 }}
          size="small"
          options={[
            { value: 0, label: 'Main' },
            { value: 1, label: 'Sidebar' },
          ]}
          onChange={onRegionChange}
        />
      )}
    </Flex>
  );
};

const CollapsibleSidebarCard = ({
  title,
  titleLabel,
  expanded,
  onToggle,
  children,
  bodyStyle,
}: {
  title: ReactNode;
  titleLabel: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
  bodyStyle?: CSSProperties;
}) => {
  const contentId = useId();

  return (
    <Card
      title={
        <Flex align="center" justify="space-between" gap={8}>
          <span>{title}</span>
          <Button
            type="text"
            size="small"
            icon={expanded ? <UpOutlined /> : <DownOutlined />}
            onClick={onToggle}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${titleLabel}`}
            aria-expanded={expanded}
            aria-controls={contentId}
            style={{ minWidth: 44, minHeight: 44 }}
          />
        </Flex>
      }
      size="small"
      styles={{ body: { ...bodyStyle, display: expanded ? bodyStyle?.display : 'none' } }}
    >
      <div id={contentId}>{children}</div>
    </Card>
  );
};

const BuildResume = () => {
  const navigate = useNavigate();
  const { resumeId } = useParams<{ resumeId?: string }>();

  const [resume, setResume] = useState<ResumeDocument | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [isPdfLoading, setIsPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isPdfPreviewOpen, setIsPdfPreviewOpen] = useState(false);
  const [editorSelection, setEditorSelection] = useState<EditorSelection | null>(null);
  const [layoutPlan, setLayoutPlan] = useState<SerializedLayoutPlan | null>(null);
  const [isTemplatePickerOpen, setIsTemplatePickerOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isAiPanelExpanded, setIsAiPanelExpanded] = useState(false);
  const [areSectionsExpanded, setAreSectionsExpanded] = useState(true);
  const [isDesignPanelExpanded, setIsDesignPanelExpanded] = useState(false);

  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [isDuplicating, setIsDuplicating] = useState(false);

  const [aiInstruction, setAiInstruction] = useState('');
  const [aiProvider, setAiProvider] = useState<AIProvider>('gemini');
  const [aiMode, setAiMode] = useState<'shared' | 'byok'>('shared');
  const [aiByokKey, setAiByokKey] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiPreview, setAiPreview] = useState<AIEditResult | null>(null);
  const [aiProposals, setAiProposals] = useState<AIProposal[]>([]);
  const [aiUndoSnapshot, setAiUndoSnapshot] = useState<ResumeDocument | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState('');
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const [isAiComposing, setIsAiComposing] = useState(false);
  const [isAiPreviewStale, setIsAiPreviewStale] = useState(false);
  const aiDraftRevision = useRef(0);
  const aiDraftHash = useRef('');
  const aiDraftRevisionAtStart = useRef<number | null>(null);
  const aiSessionId = useRef<string>(crypto.randomUUID());

  useEffect(() => {
    aiSessionId.current = crypto.randomUUID();
  }, [resumeId]);

  const contentHash = (value: ResumeDocument) =>
    JSON.stringify(value);

  useEffect(() => {
    if (!resume) return;
    aiDraftRevision.current += 1;
    aiDraftHash.current = contentHash(resume);
  }, [resume]);

  // Drag sensor: require a small movement before a drag starts so plain
  // clicks on the row's buttons still work reliably.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  // Sections in document order (the array order IS the render order).
  const orderedSections = resume?.content.sections ?? [];

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  }, [pdfUrl]);

  useEffect(() => {
    return startServerKeepAlive();
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 1024px)');
    const updateLayout = (isCompact: boolean) => setIsSidebarOpen(!isCompact);
    const handleChange = (event: MediaQueryListEvent) => updateLayout(event.matches);

    updateLayout(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    void getAISettings()
      .then((settings) => setAiProvider(settings.defaultProvider))
      .catch(() => undefined);
    void getAIUsage()
      .then(setAiUsage)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    // BuildResume is wrapped by <ProtectedRoutes>, so auth should be initialized and present.
    const user = auth.currentUser;
    if (!user) {
      setError('Your session has expired. Please sign in again.');
      setIsLoading(false);
      return;
    }

    setIsDuplicating(false);
    const loader = resumeId
      ? getResume(user.uid, resumeId)
      : loadOrCreateResume(user.uid);

    loader
      .then(setResume)
      .catch((loadError: unknown) => {
        const errorCode = loadError instanceof Error && 'code' in loadError
          ? String(loadError.code)
          : 'unknown';
        console.error('Unable to load resume:', loadError);
        if (errorCode === 'resume/not-found') {
          setError(`Resume "${resumeId}" does not exist.`);
        } else {
          setError(`Unable to load your resume (${errorCode}).`);
        }
      })
      .finally(() => setIsLoading(false));
  }, [resumeId]);

  const saveCurrentResume = async () => {
    if (!resume) return;

    try {
      await saveResume(resume);
      void message.success('Resume saved');
    } catch {
      void message.error('Unable to save resume.');
    }
  };

  const handleDuplicateCurrentResume = async () => {
    if (!resume || isDuplicating) return;

    setIsDuplicating(true);
    try {
      await saveResume(resume);
    } catch {
      setIsDuplicating(false);
      void message.error('Unable to save current resume before duplicating.');
      return;
    }

    try {
      const duplicated = await duplicateResume(resume.id);
      void message.success(`Duplicated as "${duplicated.name}"`);
      navigate(`/resumes/${encodeURIComponent(duplicated.id)}/edit`);
    } catch (dupError) {
      setIsDuplicating(false);
      void message.error(dupError instanceof Error ? dupError.message : 'Unable to duplicate resume.');
    }
  };

  const openRename = () => {
    setRenameValue(resume?.name ?? '');
    setRenameError(null);
    setIsRenameModalOpen(true);
  };

  const closeRename = () => {
    setIsRenameModalOpen(false);
    setRenameError(null);
  };

  const handleSaveRename = async () => {
    if (!resume) return;
    const user = auth.currentUser;
    if (!user) return;

    const normalized = renameValue.trim();
    const maxLength = MAX_RESUME_NAME_LENGTH ?? 30;
    if (!normalized) {
      setRenameError('Resume name cannot be empty.');
      return;
    }
    if (normalized.length > maxLength) {
      setRenameError(`Resume name must be at most ${maxLength} characters.`);
      return;
    }

    try {
      setRenameError(null);
      await renameResume(user.uid, resume.id, normalized);
      setResume((current) => (current ? { ...current, name: normalized } : current));
      void message.success('Resume renamed');
      closeRename();
    } catch (err) {
      console.error('Failed to rename resume:', err);
      setRenameError('Unable to rename resume. Please try again.');
      void message.error('Unable to rename resume.');
    }
  };

  const invalidateLayoutArtifacts = () => {
    setLayoutPlan(null);
    setPdfUrl((currentUrl) => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      return null;
    });
  };

  const handleChangeTemplate = (newTemplateId: string, newTemplateVersion = 1) => {
    if (!resume) return;

    // Preserve content, update template identity, clear stale layout/PDF state
    setResume((current) => {
      if (!current) return current;
      return {
        ...current,
        templateId: newTemplateId,
        templateVersion: newTemplateVersion,
      };
    });

    invalidateLayoutArtifacts();
    setIsTemplatePickerOpen(false);
    void message.info(`Template changed to ${newTemplateId}`);
  };

  const updateResumeValue = (path: string, value: string | number | string[] | null | undefined) => {
    setResume((currentResume) => {
      if (!currentResume) return currentResume;

      const updatedResume = structuredClone(currentResume) as ResumeDocument;
      const pathParts = path.split('.');
      let target: Record<string, unknown> = updatedResume.content as unknown as Record<string, unknown>;

      pathParts.slice(0, -1).forEach((part) => {
        const nextTarget = target[part];
        if (typeof nextTarget === 'object' && nextTarget !== null) {
          target = nextTarget as Record<string, unknown>;
        }
      });

      target[pathParts[pathParts.length - 1]] = value;
      return updatedResume;
    });
    invalidateLayoutArtifacts();
  };

  const toggleSectionEnabled = (sectionId: string) => {
    setResume((currentResume) => {
      if (!currentResume) return currentResume;
      const updatedResume = structuredClone(currentResume) as ResumeDocument;
      const section = sectionById(updatedResume.content.sections, sectionId as ResumeSectionId);
      if (section) section.enabled = !section.enabled;
      return updatedResume;
    });
    invalidateLayoutArtifacts();
  };

  const moveSectionRegion = (sectionId: string, column: 0 | 1) => {
    setResume((currentResume) => {
      if (!currentResume) return currentResume;
      const updatedResume = structuredClone(currentResume) as ResumeDocument;
      const section = sectionById(updatedResume.content.sections, sectionId as ResumeSectionId);
      if (section) section.column = column;
      return updatedResume;
    });
    invalidateLayoutArtifacts();
  };

  /**
   * Reorder sections after a drag-and-drop. `activeId` and `overId` are
   * section ids; the `sections[]` array order is the render order.
   */
  const reorderSections = (activeId: string, overId: string) => {
    setResume((currentResume) => {
      if (!currentResume || activeId === overId) return currentResume;
      const updatedResume = structuredClone(currentResume) as ResumeDocument;
      const sections = updatedResume.content.sections;

      const fromIndex = sections.findIndex((s) => s.id === activeId);
      const toIndex = sections.findIndex((s) => s.id === overId);
      if (fromIndex < 0 || toIndex < 0) return updatedResume;

      const reordered = arrayMove(sections, fromIndex, toIndex);
      updatedResume.content.sections = reordered;
      return updatedResume;
    });
    invalidateLayoutArtifacts();
  };

  const handleSectionDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    reorderSections(String(active.id), String(over.id));
  };

  const updateDesignOverride = <K extends keyof ResumeDesignOverrides>(key: K, value: ResumeDesignOverrides[K]) => {
    setResume((currentResume) => {
      if (!currentResume) return currentResume;
      const updatedResume = structuredClone(currentResume) as ResumeDocument;
      const nextOverrides = { ...(updatedResume.designOverrides ?? {}) };
      if (value === undefined || value === null) {
        delete nextOverrides[key];
      } else {
        nextOverrides[key] = value;
      }
      updatedResume.designOverrides = Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined;
      return updatedResume;
    });
    invalidateLayoutArtifacts();
  };

  // ── Item CRUD helpers ──────────────────────────────────────────────────────
  // These operate on the generic `sections[]` arrays. Skills are stored as
  // `SkillItem` objects with a `tags` list, so add/remove there edits `tags`.

  const getItemArray = (content: ResumeDocument['content'], sectionId: ResumeSectionId): unknown[] => {
    const section = sectionById(content.sections, sectionId);
    return (section?.items ?? []) as unknown[];
  };

  const getSkillTags = (content: ResumeDocument['content']): string[] => {
    const skills = sectionById(content.sections, 'skills') as SkillsSection | undefined;
    const first = skills?.items?.[0];
    return first?.tags ?? [];
  };

  const addSectionItem = (sectionId: ResumeSectionId) => {
    if (!resume) return;

    // Generate the id up-front so the popover can target the exact new item.
    const newId = `${sectionId}-${Date.now().toString(36)}`;

    setResume((currentResume) => {
      if (!currentResume) return currentResume;
      const updatedResume = structuredClone(currentResume) as ResumeDocument;

      if (sectionId === 'skills') {
        const skills = sectionById(updatedResume.content.sections, 'skills') as SkillsSection | undefined;
        if (skills && skills.items.length === 0) skills.items.push({ id: 'skills-default', tags: [] });
        skills?.items?.[0]?.tags?.push('');
      } else if (sectionId === 'summary') {
        const summary = sectionById(updatedResume.content.sections, 'summary') as SummarySection | undefined;
        if (summary) {
          summary.items.push({ id: newId, text: '' });
        }
      } else {
        const items = getItemArray(updatedResume.content, sectionId);
        const newItem = createEmptySectionItem(sectionId as Exclude<ResumeSectionId, 'skills' | 'summary'>, newId);
        items.push(newItem);
      }
      return updatedResume;
    });
    invalidateLayoutArtifacts();

    // Open the editor for the freshly added item so the user can fill it in.
    if (sectionId !== 'skills') {
      const openSelection: EditorSelection =
        sectionId === 'summary' ? { type: 'summary', id: newId }
        : sectionId === 'experience' ? { type: 'experience', id: newId }
        : sectionId === 'projects' ? { type: 'project', id: newId }
        : sectionId === 'social' ? { type: 'social', id: newId }
        : sectionId === 'education' ? { type: 'education', id: newId }
        : sectionId === 'trainingCourses' ? { type: 'trainingCourse', id: newId }
        : { type: 'achievement', id: newId };
      requestAnimationFrame(() => setEditorSelection(openSelection));
    }
  };

  const removeSectionItem = (sectionId: ResumeSectionId, itemId: string | number) => {
    setResume((currentResume) => {
      if (!currentResume) return currentResume;
      const updatedResume = structuredClone(currentResume) as ResumeDocument;

      if (sectionId === 'skills') {
        const tags = getSkillTags(updatedResume.content);
        const index = itemId as number;
        if (index >= 0 && index < tags.length) tags.splice(index, 1);
      } else {
        const items = getItemArray(updatedResume.content, sectionId);
        const index = (items as Array<{ id: string }>).findIndex((item) => item.id === itemId);
        if (index >= 0) items.splice(index, 1);
      }
      return updatedResume;
    });
    invalidateLayoutArtifacts();
  };

  const moveSectionItem = (sectionId: ResumeSectionId, itemId: string | number, direction: 'up' | 'down') => {
    setResume((currentResume) => {
      if (!currentResume) return currentResume;
      const updatedResume = structuredClone(currentResume) as ResumeDocument;

      let index = -1;
      let items: unknown[] = [];
      if (sectionId === 'skills') {
        items = getSkillTags(updatedResume.content) as unknown as unknown[];
        index = itemId as number;
      } else {
        items = getItemArray(updatedResume.content, sectionId);
        index = (items as Array<{ id: string }>).findIndex((item) => item.id === itemId);
      }

      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (index < 0 || targetIndex < 0 || targetIndex >= items.length) return updatedResume;
      [items[index], items[targetIndex]] = [items[targetIndex], items[index]];
      return updatedResume;
    });
    invalidateLayoutArtifacts();
  };

  // Map an editor selection to its section id + item index/id so the popover's
  // delete/move callbacks can act on the data model directly.
  const selectionToSection = (selection: EditorSelection): { sectionId: ResumeSectionId; itemId: string | number } | null => {
    switch (selection.type) {
      case 'summary': return { sectionId: 'summary', itemId: selection.id };
      case 'experience': return { sectionId: 'experience', itemId: selection.id };
      case 'project': return { sectionId: 'projects', itemId: selection.id };
      case 'skill': return { sectionId: 'skills', itemId: selection.index };
      case 'social': return { sectionId: 'social', itemId: selection.id };
      case 'education': return { sectionId: 'education', itemId: selection.id };
      case 'trainingCourse': return { sectionId: 'trainingCourses', itemId: selection.id };
      case 'achievement': return { sectionId: 'achievements', itemId: selection.id };
      case 'header': return null;
    }
  };

  const handleDeleteSelection = (selection: EditorSelection) => {
    const mapped = selectionToSection(selection);
    if (!mapped || !resume) { setEditorSelection(null); return; }
    removeSectionItem(mapped.sectionId, mapped.itemId);
    setEditorSelection(null);
    void message.success('Item deleted');
  };

  const handleMoveSelection = (selection: EditorSelection, direction: 'up' | 'down') => {
    const mapped = selectionToSection(selection);
    if (!mapped || !resume) return;
    moveSectionItem(mapped.sectionId, mapped.itemId, direction);
  };

  const toggleSectionsPanel = () => {
    setIsSidebarOpen(!isSidebarOpen);
  };

  const getProposalOriginal = (draft: ResumeDocument, change: AIEditResult['patch']['change']): string | string[] => {
    if (change.operation === 'update_summary') {
      const item = (sectionById(draft.content.sections, 'summary')?.items ?? [])
        .find((entry) => entry.id === change.itemId) as { text?: string } | undefined;
      return item?.text ?? '';
    }
    if (change.operation === 'update_experience_description') {
      const item = (sectionById(draft.content.sections, 'experience')?.items ?? [])
        .find((entry) => entry.id === change.itemId) as { description?: string[] } | undefined;
      return item?.description ?? [];
    }
    if (change.operation === 'update_project_description') {
      const item = (sectionById(draft.content.sections, 'projects')?.items ?? [])
        .find((entry) => entry.id === change.itemId) as { description?: string[] } | undefined;
      return item?.description ?? [];
    }
    if (change.operation === 'update_skills') {
      const item = (sectionById(draft.content.sections, 'skills')?.items ?? [])[0] as { tags?: string[] } | undefined;
      return item?.tags ?? [];
    }
    if (change.operation === 'update_achievement_description') {
      const item = (sectionById(draft.content.sections, 'achievements')?.items ?? [])
        .find((entry) => entry.id === change.itemId) as { description?: string } | undefined;
      return item?.description ?? '';
    }
    return '';
  };

  const applyProposalChange = (draft: ResumeDocument, proposal: AIProposal): ResumeDocument => {
    const updated = structuredClone(draft);
    const change = proposal.change;

    if (change.operation === 'update_summary') {
      const section = sectionById(updated.content.sections, 'summary');
      const item = section?.items.find((entry) => entry.id === change.itemId) as { text?: string } | undefined;
      if (item && typeof change.text === 'string') item.text = change.text;
    } else if (change.operation === 'update_experience_description') {
      const section = sectionById(updated.content.sections, 'experience');
      const item = section?.items.find((entry) => entry.id === change.itemId) as { description?: string[] } | undefined;
      if (item && Array.isArray(change.description)) item.description = [...change.description];
    } else if (change.operation === 'update_project_description') {
      const section = sectionById(updated.content.sections, 'projects');
      const item = section?.items.find((entry) => entry.id === change.itemId) as { description?: string[] } | undefined;
      if (item && Array.isArray(change.description)) item.description = [...change.description];
    } else if (change.operation === 'update_skills') {
      const section = sectionById(updated.content.sections, 'skills');
      const item = section?.items[0] as { tags?: string[] } | undefined;
      if (item && Array.isArray(change.tags)) item.tags = [...change.tags];
    } else if (change.operation === 'update_achievement_description') {
      const section = sectionById(updated.content.sections, 'achievements');
      const item = section?.items.find((entry) => entry.id === change.itemId) as { description?: string } | undefined;
      if (item && typeof change.description === 'string') item.description = change.description;
    }
    return updated;
  };

  const submitAiEdit = async () => {
    if (!resume || aiBusy) return;
    if (!aiInstruction.trim()) {
      setAiError('Enter an editing instruction.');
      return;
    }
    if (aiMode === 'byok' && !aiByokKey.trim()) {
      setAiError('Enter an API key to use BYOK mode.');
      return;
    }

    setAiBusy(true);
    setAiError(null);
    setAiPreview(null);
    setIsAiPreviewStale(false);
    const generationSnapshot = structuredClone(resume);
    aiDraftRevisionAtStart.current = aiDraftRevision.current;
    aiDraftHash.current = contentHash(resume);
    setAiStatus('Generating a resume edit...');
    try {
      const result = await generateAIEdit(
        resume.id,
        aiInstruction.trim(),
        aiProvider,
        aiMode === 'byok' ? aiByokKey.trim() : undefined,
        structuredClone(resume),
        aiSessionId.current,
      );
      const isStale = aiDraftRevisionAtStart.current !== aiDraftRevision.current
        || aiDraftHash.current !== contentHash(resume);
      setAiPreview(result);
      setIsAiPreviewStale(isStale);
      const change = result.patch.change;
      const proposalId = `${change.operation}:${change.itemId || 'skills'}`;
      setAiProposals((current) => [
        ...current.filter((proposal) => proposal.id !== proposalId),
        {
          id: proposalId,
          resumeId: resume.id,
          stale: isStale,
          explanation: result.explanation,
          change,
          original: getProposalOriginal(generationSnapshot, change),
        },
      ]);
      setAiStatus(isStale
        ? 'The draft changed while AI was generating. This proposal is stale; review it or rerun on the latest draft.'
        : 'Edit ready for review.');
      void getAIUsage().then(setAiUsage).catch(() => undefined);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Unable to generate an AI edit.');
      setAiStatus('');
    } finally {
      setAiBusy(false);
    }
  };

  const testAiProvider = async () => {
    if (!aiByokKey.trim()) {
      setAiError('Enter an API key before testing.');
      return;
    }
    setAiTesting(true);
    setAiError(null);
    try {
      await testAIProvider(aiProvider, aiByokKey.trim(), aiSessionId.current);
      setAiStatus(`${aiProvider === 'gemini' ? 'Gemini' : 'OpenRouter'} key verified for this session.`);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Unable to verify the API key.');
    } finally {
      setAiTesting(false);
    }
  };

  const acceptAiProposal = (proposal: AIProposal) => {
    if (!resume || proposal.resumeId !== resume.id || proposal.stale) {
      setAiError('This AI proposal is stale or belongs to another resume.');
      return;
    }
    setAiUndoSnapshot(structuredClone(resume));
    setResume((current) => current ? applyProposalChange(current, proposal) : current);
    setAiProposals((current) => current.filter((entry) => entry.id !== proposal.id));
    if (aiPreview && aiPreview.patch.change.operation === proposal.change.operation
      && aiPreview.patch.change.itemId === proposal.change.itemId) {
      setAiPreview(null);
    }
    invalidateLayoutArtifacts();
    setAiStatus('AI edit applied. Save when you are ready.');
  };

  const rejectAiProposal = (proposal: AIProposal) => {
    setAiProposals((current) => current.filter((entry) => entry.id !== proposal.id));
    if (aiPreview && aiPreview.patch.change.operation === proposal.change.operation
      && aiPreview.patch.change.itemId === proposal.change.itemId) {
      setAiPreview(null);
    }
    setAiStatus('AI proposal rejected.');
  };

  const applyAiPreview = () => {
    if (!resume || !aiPreview || isAiPreviewStale) {
      setAiError(isAiPreviewStale
        ? 'The draft changed during generation. Rerun AI on the latest draft instead of applying this stale result.'
        : 'No AI edit is available to apply.');
      return;
    }
    const proposal = aiProposals.find((entry) =>
      entry.resumeId === resume.id
      && entry.change.operation === aiPreview.patch.change.operation
      && entry.change.itemId === aiPreview.patch.change.itemId,
    );
    if (proposal) acceptAiProposal(proposal);
  };

  const undoAiEdit = () => {
    if (!aiUndoSnapshot) return;
    setResume(structuredClone(aiUndoSnapshot));
    setAiUndoSnapshot(null);
    invalidateLayoutArtifacts();
    setAiStatus('The last AI edit was undone.');
  };

  const generatePdf = async () => {
    if (!resume) return;
    if (!layoutPlan) {
      setPdfError('Resume layout is still updating. Please wait before previewing the PDF.');
      return;
    }

    // Clear stale preview state before starting a new render,
    // so the user never sees the previous PDF while loading.
    setIsPdfPreviewOpen(false);
    setPdfUrl((currentUrl) => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      return null;
    });
    setIsPdfLoading(true);
    setPdfError(null);

    try {
      const pdfBlob = await generateResumePdf(resume, layoutPlan);
      setPdfUrl((currentUrl) => {
        if (currentUrl) URL.revokeObjectURL(currentUrl);
        return URL.createObjectURL(pdfBlob);
      });
      setIsPdfPreviewOpen(true);
    } catch (pdfGenerationError) {
      setPdfError(pdfGenerationError instanceof Error ? pdfGenerationError.message : 'Unable to generate PDF.');
    } finally {
      setIsPdfLoading(false);
    }
  };

  if (isLoading) {
    return <div style={{ padding: '2rem', textAlign: 'center' }}>Loading resume...</div>;
  }

  if (error || !resume) {
    return (
      <div style={{ maxWidth: 600, margin: '3rem auto', padding: '1rem' }}>
        <Alert
          type="error"
          showIcon
          message="Resume unavailable"
          description={error ?? 'Resume not found.'}
          action={
            <Button size="small" type="primary" onClick={() => navigate('/dashboard')}>
              Back to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  const adapter = getTemplateAdapterSafe(resume.templateId);
  const isSingleRegion = (adapter?.definition.regions.length ?? 0) <= 1;
  const availableTemplates = listTemplates();
  const workspaceClassName = [
    classes.workspace,
    !isSidebarOpen && classes.sidebarCollapsed,
  ].filter(Boolean).join(' ');

  return (
      <>
          <Spin spinning={isDuplicating} fullscreen tip="Duplicating resume..." />
          <div className={classes.page}>
            <div className={`no-print ${classes.toolbar}`}>
              <Flex gap={12} wrap="wrap" align="center" justify="space-between">
                <Space wrap>
                  <Button onClick={() => navigate('/dashboard')}>← Resumes</Button>
                  <Typography.Title level={5} style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ cursor: 'default' }}>{resume.name || 'Untitled Resume'}</span>
                    <Button size="small" type="text" icon={<EditOutlined />} onClick={openRename} aria-label="Rename resume" />
                  </Typography.Title>
                  <Button type="primary" icon={<FilePdfOutlined />} onClick={generatePdf} loading={isPdfLoading} disabled={!layoutPlan}>
                    {isPdfLoading ? 'Preparing PDF...' : 'Preview PDF'}
                  </Button>
                  <Button icon={<SaveOutlined />} onClick={saveCurrentResume}>Save</Button>
                  <Button
                    icon={<CopyOutlined />}
                    onClick={handleDuplicateCurrentResume}
                    loading={isDuplicating}
                    disabled={isDuplicating}
                  >
                    Duplicate
                  </Button>
                  <Button icon={<AppstoreOutlined />} onClick={() => setIsTemplatePickerOpen(true)}>
                    Change Template ({adapter?.definition.name ?? resume.templateId})
                  </Button>
                  {pdfUrl && (
                    <Button icon={<DownloadOutlined />} href={pdfUrl} download={`${resume.name || 'resume'}.pdf`}>
                      Download PDF
                    </Button>
                  )}
                </Space>
                <Space wrap>
                  <Button
                    icon={isSidebarOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
                    onClick={toggleSectionsPanel}
                    aria-label={`${isSidebarOpen ? 'Hide' : 'Show'} editor sidebar`}
                    aria-expanded={isSidebarOpen}
                    aria-controls="resume-controls-panel"
                  >
                    Editor Sidebar
                  </Button>
                </Space>
              </Flex>
              {(pdfError || layoutPlan?.pages.some((page) => page.regions.some((region) => region.overflowedBlockIds.length > 0))) && (
                <Flex vertical gap={8} className={classes.statusMessages}>
                  {pdfError && <Alert type="error" showIcon message={pdfError} closable onClose={() => setPdfError(null)} />}
                  {layoutPlan?.pages.some((page) => page.regions.some((region) => region.overflowedBlockIds.length > 0)) && (
                    <Alert
                      type="warning"
                      showIcon
                      message="Some content is taller than one page and may need shortening."
                    />
                  )}
                </Flex>
              )}
            </div>

            <div className={workspaceClassName} aria-label="Resume editor workspace">
              <aside
                id="resume-controls-panel"
                className={`${classes.leftPanel} no-print`}
                aria-label="Resume editor controls"
                tabIndex={0}
              >
                <Flex vertical gap={12}>
                  <Typography.Title level={5} style={{ margin: 0 }}>Editor Sidebar</Typography.Title>

                  <CollapsibleSidebarCard
                    title={
                      <Flex align="center" gap={8}>
                        <RobotOutlined />
                        <span>AI Resume Assistant</span>
                      </Flex>
                    }
                    titleLabel="AI Resume Assistant"
                    expanded={isAiPanelExpanded}
                    onToggle={() => setIsAiPanelExpanded((expanded) => !expanded)}
                  >
                    <Flex vertical gap={12}>
                      <Flex gap={8} wrap="wrap" align="center">
                        <Select
                          aria-label="AI provider"
                          value={aiProvider}
                          onChange={setAiProvider}
                          options={[
                            { value: 'gemini', label: 'Gemini' },
                            { value: 'openrouter', label: 'OpenRouter' },
                          ]}
                          style={{ width: 150 }}
                        />
                        <Select
                          aria-label="AI key mode"
                          value={aiMode}
                          onChange={(value: 'shared' | 'byok') => setAiMode(value)}
                          options={[
                            { value: 'shared', label: 'Shared allowance' },
                            { value: 'byok', label: 'Use my API key' },
                          ]}
                          style={{ width: 170 }}
                        />
                        {aiUsage && aiMode === 'shared' && (
                          <Typography.Text type="secondary">
                            {aiUsage.sharedRemaining} of {aiUsage.sharedLimit} shared requests remaining this month
                          </Typography.Text>
                        )}
                      </Flex>

                      {aiMode === 'byok' && (
                        <Flex gap={8} wrap="wrap" align="center">
                          <Input.Password
                            aria-label="BYOK API key"
                            placeholder="Session-only API key"
                            value={aiByokKey}
                            onChange={(event) => setAiByokKey(event.target.value)}
                            style={{ width: '100%', maxWidth: 360 }}
                            autoComplete="off"
                          />
                          <Button onClick={testAiProvider} loading={aiTesting}>Test key</Button>
                          <Typography.Text type="secondary">Never stored by the app or browser.</Typography.Text>
                        </Flex>
                      )}

                      <Input.TextArea
                        aria-label="Instruction for the AI resume assistant"
                        value={aiInstruction}
                        onChange={(event) => setAiInstruction(event.target.value)}
                        onCompositionStart={() => setIsAiComposing(true)}
                        onCompositionEnd={() => setIsAiComposing(false)}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || isAiComposing) return;
                          if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            void submitAiEdit();
                          }
                        }}
                        placeholder="Example: Rewrite my summary to emphasize distributed systems and measurable impact."
                        autoSize={{ minRows: 2, maxRows: 5 }}
                        maxLength={1500}
                      />

                      <Flex gap={8} wrap="wrap" align="center">
                        <Button type="primary" loading={aiBusy} onClick={submitAiEdit}>Generate edit</Button>
                        {aiUndoSnapshot && (
                          <Button icon={<UndoOutlined />} onClick={undoAiEdit}>Undo last AI edit</Button>
                        )}
                      </Flex>

                      <Typography.Text type="secondary">
                        Standard privacy protection masks direct identifiers and known text patterns before provider requests.
                        Placeholder protection is not guaranteed anonymity.
                      </Typography.Text>

                      {aiError && <Alert type="error" showIcon message={aiError} />}
                      {aiStatus && <div role="status" aria-live="polite">{aiStatus}</div>}

                      {aiPreview && (
                        <Alert
                          type={isAiPreviewStale ? 'warning' : 'info'}
                          showIcon
                          message={isAiPreviewStale ? 'Stale AI proposal' : 'Review the proposed edit'}
                          description={
                            <Flex vertical gap={12} style={{ marginTop: 8 }}>
                              <Typography.Text>{aiPreview.explanation}</Typography.Text>
                              <Flex gap={8}>
                                <Button type="primary" size="small" disabled={isAiPreviewStale} onClick={applyAiPreview}>Apply edit</Button>
                                <Button
                                  size="small"
                                  onClick={() => {
                                    setAiPreview(null);
                                    setAiProposals([]);
                                    setAiStatus('AI edit discarded.');
                                  }}
                                >
                                  Discard
                                </Button>
                              </Flex>
                            </Flex>
                          }
                        />
                      )}
                    </Flex>
                  </CollapsibleSidebarCard>

                  <CollapsibleSidebarCard
                    title="Sections — drag to reorder"
                    titleLabel="Sections"
                    expanded={areSectionsExpanded}
                    onToggle={() => setAreSectionsExpanded((expanded) => !expanded)}
                    bodyStyle={{ paddingBottom: 4 }}
                  >
                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleSectionDragEnd}>
                      <SortableContext items={orderedSections.map((section) => section.id)} strategy={verticalListSortingStrategy}>
                        <Flex vertical gap={4}>
                          {orderedSections.map((section) => (
                            <SortableSectionRow
                              key={section.id}
                              section={section}
                              hideRegion={isSingleRegion}
                              onToggle={() => toggleSectionEnabled(section.id)}
                              onAddItem={() => addSectionItem(section.id)}
                              onRegionChange={(column) => moveSectionRegion(section.id, column)}
                            />
                          ))}
                        </Flex>
                      </SortableContext>
                    </DndContext>
                  </CollapsibleSidebarCard>

                  <CollapsibleSidebarCard
                    title="Design"
                    titleLabel="Design"
                    expanded={isDesignPanelExpanded}
                    onToggle={() => setIsDesignPanelExpanded((expanded) => !expanded)}
                  >
                    <Row gutter={[12, 12]}>
                      {resume.templateId === 'classic' && (
                        <Col xs={24} sm={12}>
                          <Typography.Text type="secondary">Column split</Typography.Text>
                          <Select
                            value={resume.designOverrides?.sidebarWidth ?? 40}
                            options={[
                              { value: 40, label: '60 - 40' },
                              { value: 30, label: '70 - 30' },
                              { value: 45, label: '55 - 45' },
                              { value: 35, label: '65 - 35' },
                            ]}
                            onChange={(value) => updateDesignOverride('sidebarWidth', Number(value))}
                            style={{ width: '100%' }}
                          />
                        </Col>
                      )}
                      <Col xs={24} sm={12}>
                        <Typography.Text type="secondary">Font</Typography.Text>
                        <Select
                          value={resume.designOverrides?.fontFamily ?? 'Inter'}
                          options={[
                            { value: 'Inter', label: 'Inter' },
                            { value: 'Arial', label: 'Arial' },
                            { value: 'Georgia', label: 'Georgia' },
                          ]}
                          onChange={(value) => updateDesignOverride('fontFamily', value)}
                          style={{ width: '100%' }}
                        />
                      </Col>
                      <Col xs={24} sm={12}>
                        <Typography.Text type="secondary">Base size</Typography.Text>
                        <InputNumber
                          value={resume.designOverrides?.fontSize ?? 10}
                          min={8}
                          max={18}
                          step={1}
                          onChange={(value) => updateDesignOverride('fontSize', Number(value ?? 10))}
                          style={{ width: '100%' }}
                        />
                      </Col>
                      <Col xs={24} sm={12}>
                        <Typography.Text type="secondary">Page margin</Typography.Text>
                        <InputNumber
                          value={resume.designOverrides?.pageMargin ?? 60}
                          min={20}
                          max={120}
                          step={5}
                          onChange={(value) => updateDesignOverride('pageMargin', Number(value ?? 60))}
                          style={{ width: '100%' }}
                        />
                      </Col>
                      <Col xs={24} sm={12}>
                        <Typography.Text type="secondary">Line height</Typography.Text>
                        <InputNumber
                          value={resume.designOverrides?.lineHeight ?? 1.2}
                          min={0.8}
                          max={2}
                          step={0.05}
                          onChange={(value) => updateDesignOverride('lineHeight', Number(value ?? 1.2))}
                          style={{ width: '100%' }}
                        />
                      </Col>
                      <Col xs={24} sm={12}>
                        <Typography.Text type="secondary">Section gap</Typography.Text>
                        <InputNumber
                          value={resume.designOverrides?.sectionSpacing ?? 14}
                          min={0}
                          max={40}
                          step={1}
                          onChange={(value) => updateDesignOverride('sectionSpacing', Number(value ?? 14))}
                          style={{ width: '100%' }}
                        />
                      </Col>
                      <Col xs={24} sm={12}>
                        <Typography.Text type="secondary">Item gap</Typography.Text>
                        <InputNumber
                          value={resume.designOverrides?.itemSpacing ?? 8}
                          min={0}
                          max={40}
                          step={1}
                          onChange={(value) => updateDesignOverride('itemSpacing', Number(value ?? 8))}
                          style={{ width: '100%' }}
                        />
                      </Col>
                    </Row>
                  </CollapsibleSidebarCard>
                </Flex>
              </aside>

              <main className={classes.preview} aria-label="Resume preview">
                <div className={classes.container}>
                  <MainResume
                    resume={resume}
                    onChange={updateResumeValue}
                    onSelectEditor={setEditorSelection}
                    onLayoutPlanChange={setLayoutPlan}
                    aiProposals={aiProposals}
                    onAcceptAiProposal={acceptAiProposal}
                    onRejectAiProposal={rejectAiProposal}
                  />
                </div>
              </main>

            </div>
          </div>

          <Modal
            open={isRenameModalOpen}
            title="Rename Resume"
            onCancel={closeRename}
            onOk={handleSaveRename}
            okText="Save"
            cancelText="Cancel"
            destroyOnClose
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Typography.Text type="secondary">Resume name</Typography.Text>
              <input
                value={renameValue}
                onChange={(e) => {
                  setRenameValue(e.target.value);
                  if (renameError) setRenameError(null);
                }}
                maxLength={MAX_RESUME_NAME_LENGTH ?? 30}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  border: '1px solid var(--border-color)',
                  borderRadius: 6,
                }}
              />
              {renameError && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  {renameError}
                </Typography.Text>
              )}
            </div>
          </Modal>

          {/* Change Template Modal (Placeholder previews per §48) */}
          <Modal
            open={isTemplatePickerOpen}
            title="Choose a Template"
            onCancel={() => setIsTemplatePickerOpen(false)}
            footer={null}
            width={640}
            destroyOnHidden
          >
            <Typography.Paragraph type="secondary">
              Switching templates preserves all your resume content. The layout and styles will adapt to the selected template.
            </Typography.Paragraph>
            <Row gutter={[16, 16]}>
              {availableTemplates.map((template) => {
                const isCurrent = template.id === resume.templateId;
                return (
                  <Col key={template.id} xs={24} sm={12}>
                    <Card
                      hoverable
                      style={{
                        textAlign: 'center',
                        borderColor: isCurrent ? '#1e90ff' : undefined,
                        borderWidth: isCurrent ? 2 : 1,
                      }}
                      onClick={() => handleChangeTemplate(template.id, template.version)}
                    >
                      <div
                        style={{
                          height: 120,
                          background: '#f5f7fa',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: 4,
                          marginBottom: 12,
                          color: '#6b7280',
                          fontWeight: 500,
                        }}
                      >
                        {template.preview?.label ?? template.name}
                      </div>
                      <Typography.Title level={5} style={{ margin: 0 }}>
                        {template.name}
                      </Typography.Title>
                      {isCurrent && (
                        <Typography.Text type="success" style={{ fontSize: 12 }}>
                          Active template
                        </Typography.Text>
                      )}
                    </Card>
                  </Col>
                );
              })}
            </Row>
          </Modal>

          {isPdfPreviewOpen && pdfUrl && (
            <Modal
              open={isPdfPreviewOpen}
              closable={false}
              onCancel={() => setIsPdfPreviewOpen(false)}
              footer={null}
              width="90%"
              styles={{ body: { padding: 0, height: 'calc(100vh - 130px)' } }}
              title={
                <Flex align="center" justify="space-between">
                  <Typography.Text strong>PDF preview</Typography.Text>
                  <Space>
                    <Button size="small" icon={<DownloadOutlined />} href={pdfUrl} download={`${resume.name || 'resume'}.pdf`}>
                      Download
                    </Button>
                    <Button size="small" icon={<CloseOutlined />} onClick={() => setIsPdfPreviewOpen(false)}>
                      Close
                    </Button>
                  </Space>
                </Flex>
              }
            >
              <iframe
                title="Generated resume PDF"
                src={pdfUrl}
                style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
              />
            </Modal>
          )}
          {editorSelection && (
            <ResumeEditorPopover
              resume={resume}
              selection={editorSelection}
              onChange={updateResumeValue}
              onClose={() => setEditorSelection(null)}
              onDeleteItem={handleDeleteSelection}
              onMoveItem={handleMoveSelection}
            />
          )}
      </>
  )
}

export default BuildResume;
