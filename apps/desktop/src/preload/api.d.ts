import type {
  AssistantEvent,
  AssistantRequest,
  AssistantSettings,
  ChatGPTState,
} from '../shared/assistant'
import type { RenderedImage } from '../shared/render'
/** A long core request's progress; `fraction` is null when it has finished. */
export interface CoreProgress {
  id: number
  method: string
  fraction: number | null
  message: string
}
export type CallResult =
  { ok: true; value: unknown } | { ok: false; error: string; code: number; errorCode?: string }

export interface OpenForgeApi {
  platform: string
  chatGPTState(): Promise<ChatGPTState>
  chatGPTModels(): Promise<ChatGPTState['models']>
  signInChatGPT(id?: string): Promise<ChatGPTState>
  selectChatGPT(id: string): Promise<ChatGPTState>
  signOutChatGPT(id: string): Promise<string>
  cancelChatGPT(): void
  openChatGPTUsage(): Promise<void>
  assistantSettings(): Promise<AssistantSettings>
  saveAssistantSettings(settings: AssistantSettings, key?: string): Promise<AssistantSettings>
  testAssistant(): Promise<string>
  askAssistant(request: AssistantRequest): Promise<void>
  stopAssistant(): void
  acceptAssistant(id: string): Promise<void>
  discardAssistant(): Promise<void>
  onAssistant(handler: (event: AssistantEvent) => void): () => void
  /** Call a core method (JSON-RPC). */
  call(method: string, params?: unknown): Promise<CallResult>
  /** `part`/`document`: open an .ofp, .ofa or .ofd; `component`/`model`: an .ofp or .ofa; `import`: STEP/IGES, meshes and point clouds; `step`: STEP only; `standard`: .ofstd; `template`: .ofdt; `folder`: a folder. */
  openDialog(
    kind:
      | 'part'
      | 'document'
      | 'component'
      | 'import'
      | 'step'
      | 'model'
      | 'standard'
      | 'template'
      | 'folder'
      | 'material_library'
      | 'image'
      | 'pdf_template',
  ): Promise<string | null>
  saveDialog(
    kind:
      | 'part'
      | 'assembly'
      | 'drawing'
      | 'export'
      | 'csv'
      | 'pdf'
      | 'dxf'
      | 'drawing-export'
      | 'standard'
      | 'material_library'
      | 'image'
      | 'pdf3d'
      | 'video'
      | 'pdf_template',
    defaultName: string,
  ): Promise<string | null>
  /** Report the window title, unsaved-changes state and file. */
  setDocState(title: string, dirty: boolean, path?: string | null): void
  /** Close the window without asking again. */
  closeWindow(): void
  /** Open a file in its own window (or focus the window that has it). */
  openWindow(path: string): void
  /** Open a new drawing window with a standard 3 view of a saved model. */
  openDrawing(model: string): void
  /** A temporary file to write a PDF to for printing. */
  printPath(): Promise<string>
  /** Open a PDF in the system viewer to print it. */
  openPrint(path: string): Promise<void>
  /** Tell other windows a file was saved, so assemblies using it reload. */
  notifySaved(path: string): void
  onFileSaved(handler: (path: string) => void): () => void
  /** What this window was opened for. */
  launch(): {
    open: string | null
    kind: 'part' | 'assembly' | 'drawing' | null
    /** A model to make the new drawing from. */
    model: string | null
  }
  onMenu(handler: (command: string) => void): () => void
  onCoreCrashed(handler: () => void): () => void
  /** Progress of long core requests (recognition, analyses, publishing, exports). */
  onProgress(handler: (progress: CoreProgress) => void): () => void
  /** Render a job (render/job.ts) in this document's render window. */
  openRender(job: unknown): Promise<void>
  /** Ask where and write a WebM recording; the path, or null if cancelled. */
  saveRecording(video: Uint8Array, name: string): Promise<string | null>
  /** Cancel the core requests in flight; they fail with E_CANCELLED and change nothing. */
  cancelCore(): void
}

/** What render windows have instead. */
export interface RenderApi {
  /** The job to render, and word of a new one. */
  renderJob(): Promise<unknown>
  onRenderJob(handler: () => void): () => void
  /** Ask where and write the picture; the path, or null if cancelled. */
  saveImage(image: RenderedImage): Promise<string | null>
  copyImage(image: RenderedImage): Promise<void>
  onMenu(handler: (command: string) => void): () => void
}

declare global {
  interface Window {
    openforge: OpenForgeApi
    /** Only in render windows, which have no `openforge`. */
    openforgeRender: RenderApi
  }
}
