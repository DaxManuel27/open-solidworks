import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

interface Pending {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  /** Whether the core has reported progress on it. */
  reported: boolean
}

/** A long request's progress, or its end (`fraction` null) once it reported any. */
export interface Progress {
  id: number
  method: string
  fraction: number | null
  message: string
}

export class CoreError extends Error {
  constructor(
    message: string,
    readonly code: number,
    /** Stable error code such as `E_CANCELLED`, when the core gave one. */
    readonly errorCode?: string,
  ) {
    super(message)
  }
}

/** Finds the `openforge` core binary: OPENFORGE_CORE, the packaged copy, or a cargo build. */
export function findCore(appPath: string, resourcesPath: string): string {
  const exe = process.platform === 'win32' ? 'openforge.exe' : 'openforge'
  const candidates = [
    process.env['OPENFORGE_CORE'],
    join(resourcesPath, exe),
    join(appPath, '../../target/debug', exe),
    join(appPath, '../../target/release', exe),
  ]
  const found = candidates.find((c): c is string => !!c && existsSync(c))
  if (!found) {
    throw new Error(`OpenForge core not found. Build it with "cargo build" first.`)
  }
  return found
}

/** The Rust core process, spoken to with JSON-RPC over stdin/stdout. */
export class CoreProcess {
  private child: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  onExit: (code: number | null) => void = () => {}
  onProgress: (progress: Progress) => void = () => {}

  constructor(private readonly path: string) {}

  start(): void {
    const child = spawn(this.path, ['serve'], { stdio: 'pipe' })
    this.child = child
    createInterface({ input: child.stdout }).on('line', (line) => this.receive(line))
    child.stderr.on('data', (d: Buffer) => process.stderr.write(`[core] ${d.toString()}`))
    child.on('exit', (code) => {
      this.child = null
      for (const p of this.pending.values())
        p.reject(new CoreError('The core stopped unexpectedly.', -1))
      this.pending.clear()
      this.onExit(code)
    })
  }

  call(method: string, params: unknown): Promise<unknown> {
    if (!this.child) return Promise.reject(new CoreError('The core is not running.', -1))
    const id = this.nextId++
    const msg = JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} })
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject, reported: false })
      this.child?.stdin.write(msg + '\n')
    })
  }

  stop(): void {
    this.child?.kill()
  }

  /** Cancel every request still waiting or running; each fails with E_CANCELLED. */
  cancel(): void {
    for (const id of this.pending.keys()) {
      const msg = { jsonrpc: '2.0', method: '$/cancelRequest', params: { id } }
      this.child?.stdin.write(JSON.stringify(msg) + '\n')
    }
  }

  private receive(line: string): void {
    let msg: {
      id?: number
      method?: string
      params?: { id?: number; fraction?: number; message?: string }
      result?: unknown
      error?: { code: number; message: string; data?: { code?: string } }
    }
    try {
      msg = JSON.parse(line)
    } catch {
      process.stderr.write(`[core] unparseable output: ${line}\n`)
      return
    }
    if (msg.method === '$/progress') {
      const id = msg.params?.id
      const p = typeof id === 'number' ? this.pending.get(id) : undefined
      if (!p || typeof id !== 'number') return
      p.reported = true
      this.onProgress({
        id,
        method: p.method,
        fraction: msg.params?.fraction ?? 0,
        message: msg.params?.message ?? '',
      })
      return
    }
    if (typeof msg.id !== 'number') return
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    if (p.reported) this.onProgress({ id: msg.id, method: p.method, fraction: null, message: '' })
    if (msg.error) p.reject(new CoreError(msg.error.message, msg.error.code, msg.error.data?.code))
    else p.resolve(msg.result)
  }
}
