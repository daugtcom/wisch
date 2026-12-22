import type { AgentCommandName } from './types'

/** A JSON-Schema-like description, shaped for WebMCP `inputSchema`/`outputSchema`. */
export interface JsonSchema {
  type?: string | string[]
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean | JsonSchema
  items?: JsonSchema
  enum?: readonly unknown[]
  const?: unknown
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  minimum?: number
  minLength?: number
  format?: string
  $defs?: Record<string, JsonSchema>
}

export interface AgentToolSchema {
  name: AgentCommandName
  description: string
  inputSchema: JsonSchema
  outputSchema: JsonSchema
}

const versionTagSchema: JsonSchema = {
  type: 'string',
  description: 'Opaque version tag from read_file or a previous write.',
}

const nullableVersionTagSchema: JsonSchema = {
  anyOf: [versionTagSchema, { type: 'null' }],
  description:
    'Version tag the edit is based on. Pass null when creating a file that must not exist yet.',
}

const baseVersionTagProperty: JsonSchema = {
  ...nullableVersionTagSchema,
  description:
    'Version tag the edit is based on, or null to create only when absent. A mismatch returns a stale error and never overwrites.',
}

const pathSchema: JsonSchema = {
  type: 'string',
  description: 'Workspace-relative POSIX path, for example bids/response.md.',
}

const documentPathSchema: JsonSchema = {
  type: 'string',
  description: 'Workspace-relative path of a Markdown document, for example bids/response.md.',
}

const diagnosticSchema: JsonSchema = {
  type: 'object',
  description: 'One problem found in the document or workspace.',
  properties: {
    severity: { type: 'string', enum: ['error', 'warning'] },
    code: { type: 'string' },
    message: { type: 'string' },
    source: { type: 'string' },
    location: { type: 'object' },
    suggestion: { type: 'string' },
  },
  required: ['severity', 'code', 'message', 'source'],
}

const errorSchema: JsonSchema = {
  type: 'object',
  properties: {
    code: {
      type: 'string',
      enum: [
        'invalid-input',
        'invalid-path',
        'path-not-allowed',
        'not-found',
        'stale',
        'ambiguous',
        'invalid-source',
        'blocked',
        'render-failed',
        'not-supported',
        'target-exists',
        'permission-lost',
        'internal',
      ],
    },
    message: { type: 'string' },
    path: { type: 'string' },
    currentVersionTag: {
      anyOf: [{ type: 'string' }, { type: 'null' }],
      description: 'Only on stale: the current version tag, or null when the file does not exist.',
    },
    count: { type: 'number' },
    blocking: { type: 'array', items: diagnosticSchema },
    diagnostics: { type: 'array', items: diagnosticSchema },
  },
  required: ['code'],
}

function resultSchema(value: JsonSchema): JsonSchema {
  return {
    anyOf: [
      {
        type: 'object',
        properties: { ok: { const: true }, value },
        required: ['ok', 'value'],
      },
      {
        type: 'object',
        properties: { ok: { const: false }, error: errorSchema },
        required: ['ok', 'error'],
      },
    ],
  }
}

const emptyInput: JsonSchema = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
}

const writeValueSchema: JsonSchema = {
  type: 'object',
  properties: {
    path: pathSchema,
    versionTag: versionTagSchema,
  },
  required: ['path', 'versionTag'],
}

const fileKindEnum = [
  'document',
  'template',
  'profile',
  'theme',
  'layout',
  'asset',
  'workspace-settings',
]

const layoutFieldSchema: JsonSchema = {
  type: 'object',
  description: 'A layout field declaration with type, required flag, label, help, default and nested fields.',
  additionalProperties: true,
}

export const AGENT_TOOL_SCHEMAS: Readonly<Record<AgentCommandName, AgentToolSchema>> = {
  list_workspace: {
    name: 'list_workspace',
    description:
      'List every non-ignored file in the workspace with its kind (document, template, profile, theme, layout, asset, workspace-settings), size and version tag.',
    inputSchema: emptyInput,
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: pathSchema,
              kind: { type: 'string', enum: fileKindEnum },
              id: { type: 'string' },
              size: { type: 'number' },
              versionTag: versionTagSchema,
            },
            required: ['path', 'kind'],
          },
        },
      },
      required: ['files'],
    }),
  },

  read_file: {
    name: 'read_file',
    description: 'Read a workspace file as UTF-8 text with its version tag and kind.',
    inputSchema: {
      type: 'object',
      properties: { path: pathSchema },
      required: ['path'],
      additionalProperties: false,
    },
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        path: pathSchema,
        content: { type: 'string' },
        versionTag: versionTagSchema,
        kind: { type: 'string', enum: fileKindEnum },
      },
      required: ['path', 'content', 'versionTag', 'kind'],
    }),
  },

  get_layout_fields: {
    name: 'get_layout_fields',
    description:
      'Read a layout\'s declared document fields and profile fields. Built-in layouts without workspace declarations return empty declarations.',
    inputSchema: {
      type: 'object',
      properties: {
        layout: { type: 'string', description: 'Layout ID, such as tender-response.' },
      },
      required: ['layout'],
      additionalProperties: false,
    },
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        layout: { type: 'string' },
        fields: { type: 'object', additionalProperties: layoutFieldSchema },
        profile: { type: 'object', additionalProperties: layoutFieldSchema },
        diagnostics: { type: 'array', items: diagnosticSchema },
        source: { type: 'string' },
      },
      required: ['layout', 'fields', 'profile', 'diagnostics'],
    }),
  },

  create_document: {
    name: 'create_document',
    description:
      'Create a blank document or a document copied from a template. Active workspace defaults are recorded in frontmatter. Requires baseVersionTag null to ensure nothing is overwritten.',
    inputSchema: {
      type: 'object',
      properties: {
        path: documentPathSchema,
        baseVersionTag: { ...baseVersionTagProperty, description: 'Must be null: only creates documents that do not exist yet.' },
        template: { type: 'string', description: 'Optional template ID inside templates/, without .md.' },
        title: { type: 'string', description: 'Optional title for a blank document.' },
      },
      required: ['path', 'baseVersionTag'],
      additionalProperties: false,
    },
    outputSchema: resultSchema(writeValueSchema),
  },

  set_field: {
    name: 'set_field',
    description:
      'Set one frontmatter value by dotted path (for example recipient.name), preserving comments, other fields and body bytes. Rejects invalid source.',
    inputSchema: {
      type: 'object',
      properties: {
        path: documentPathSchema,
        baseVersionTag: baseVersionTagProperty,
        field: { type: 'string', description: 'Field path; dots separate nested keys, such as recipient.name.' },
        value: {
          description: 'New JSON value: string, number, boolean, null, array or object.',
        },
      },
      required: ['path', 'baseVersionTag', 'field', 'value'],
      additionalProperties: false,
    },
    outputSchema: resultSchema(writeValueSchema),
  },

  replace_text: {
    name: 'replace_text',
    description:
      'Replace exact text in a document with new text. Fails with not-found when absent and ambiguous when more than one occurrence exists unless occurrence (1-based) is given.',
    inputSchema: {
      type: 'object',
      properties: {
        path: documentPathSchema,
        baseVersionTag: baseVersionTagProperty,
        find: { type: 'string', minLength: 1, description: 'Exact text to find.' },
        replace: { type: 'string', description: 'Text to put in its place.' },
        occurrence: {
          type: 'integer',
          minimum: 1,
          description: 'Optional 1-based occurrence to replace when the text appears more than once.',
        },
      },
      required: ['path', 'baseVersionTag', 'find', 'replace'],
      additionalProperties: false,
    },
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        path: pathSchema,
        versionTag: versionTagSchema,
        replaced: { type: 'number' },
      },
      required: ['path', 'versionTag', 'replaced'],
    }),
  },

  write_document: {
    name: 'write_document',
    description:
      'Replace a whole document. Requires baseVersionTag; a stale tag is rejected and a "Before agent edit" history entry is created.',
    inputSchema: {
      type: 'object',
      properties: {
        path: documentPathSchema,
        baseVersionTag: baseVersionTagProperty,
        content: { type: 'string', description: 'Complete new Markdown source.' },
      },
      required: ['path', 'baseVersionTag', 'content'],
      additionalProperties: false,
    },
    outputSchema: resultSchema(writeValueSchema),
  },

  write_file: {
    name: 'write_file',
    description:
      'Write a profile, theme, layout, template or wisch.json file. Only paths under profiles/, themes/, layouts/, templates/ or exactly wisch.json are allowed; path escapes are refused.',
    inputSchema: {
      type: 'object',
      properties: {
        path: pathSchema,
        baseVersionTag: baseVersionTagProperty,
        content: { type: 'string', description: 'Complete new UTF-8 file content.' },
      },
      required: ['path', 'baseVersionTag', 'content'],
      additionalProperties: false,
    },
    outputSchema: resultSchema(writeValueSchema),
  },

  validate: {
    name: 'validate',
    description:
      'Validate a document: settings resolution, formulas, placeholders, layout fields, media, markdown and theme. Returns diagnostics and whether PDF export is allowed.',
    inputSchema: {
      type: 'object',
      properties: { path: documentPathSchema },
      required: ['path'],
      additionalProperties: false,
    },
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        path: pathSchema,
        diagnostics: { type: 'array', items: diagnosticSchema },
        canExport: { type: 'boolean' },
        blocking: { type: 'array', items: diagnosticSchema },
      },
      required: ['path', 'diagnostics', 'canExport', 'blocking'],
    }),
  },

  render_preview: {
    name: 'render_preview',
    description:
      'Render a preview through the injected renderer and return page count, small page images and layout warnings.',
    inputSchema: {
      type: 'object',
      properties: { path: documentPathSchema },
      required: ['path'],
      additionalProperties: false,
    },
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        pageCount: { type: 'number' },
        pages: {
          type: 'array',
          items: { type: 'string', format: 'binary', description: 'Small page image bytes.' },
        },
        warnings: { type: 'array', items: { type: 'string' } },
      },
      required: ['pageCount', 'pages', 'warnings'],
    }),
  },

  save_version: {
    name: 'save_version',
    description:
      'Create a named history entry ("Save version") for the current document source. Requires the current version tag.',
    inputSchema: {
      type: 'object',
      properties: {
        path: documentPathSchema,
        baseVersionTag: baseVersionTagProperty,
        name: { type: 'string', minLength: 1, description: 'Name the user chooses for this version.' },
      },
      required: ['path', 'baseVersionTag', 'name'],
      additionalProperties: false,
    },
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        path: pathSchema,
        entry: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
            kind: { type: 'string', enum: ['created', 'agent-edit', 'export', 'idle', 'named', 'sent'] },
            name: { type: 'string' },
            note: { type: 'string' },
            file: { type: 'string' },
          },
          required: ['id', 'createdAt', 'kind', 'file'],
        },
      },
      required: ['path', 'entry'],
    }),
  },

  prepare_export: {
    name: 'prepare_export',
    description:
      'Render the final PDF for download. Refused with error code blocked when validation blocks export.',
    inputSchema: {
      type: 'object',
      properties: { path: documentPathSchema },
      required: ['path'],
      additionalProperties: false,
    },
    outputSchema: resultSchema({
      type: 'object',
      properties: {
        pdf: { type: 'string', format: 'binary', description: 'PDF bytes.' },
        pageCount: { type: 'number' },
        warnings: { type: 'array', items: { type: 'string' } },
      },
      required: ['pdf', 'pageCount', 'warnings'],
    }),
  },
}

/** Ordered list of every tool schema, ready for WebMCP registration. */
export const AGENT_COMMAND_SCHEMAS: readonly AgentToolSchema[] = Object.values(AGENT_TOOL_SCHEMAS)
