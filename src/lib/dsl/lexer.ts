// Structurizr DSL Lexer — tokenizes DSL source text into a stream of tokens
// with line/column tracking for error reporting.

export type TokenType =
    | 'KEYWORD'
    | 'IDENTIFIER'
    | 'STRING'
    | 'ARROW'
    | 'LBRACE'
    | 'RBRACE'
    | 'EQUALS'
    | 'STAR'
    | 'DOT'
    | 'NEWLINE'
    | 'COMMENT'
    | 'NUMBER'
    /** An unquoted expression word of an `include`/`exclude` statement
     *  (`element.tag==Database`, `->api->`), exactly as written. */
    | 'EXPRESSION'
    | 'EOF'

export interface Token {
    type: TokenType
    value: string
    line: number
    column: number
}

const KEYWORDS = new Set([
    'workspace',
    'model',
    'views',
    'person',
    'softwareSystem',
    'softwaresystem',
    'container',
    'component',
    'group',
    'enterprise',
    'element',
    'relationship',
    'styles',
    'systemLandscape',
    'systemlandscape',
    'systemContext',
    'systemcontext',
    'dynamic',
    'deployment',
    'filtered',
    'custom',
    'include',
    'exclude',
    'autoLayout',
    'autolayout',
    'animation',
    'title',
    'description',
    'technology',
    'tags',
    'url',
    'properties',
    'perspectives',
    'extends',
    'theme',
    'themes',
    'branding',
    'terminology',
    'configuration',
    'users',
    'deploymentEnvironment',
    'deploymentNode',
    'infrastructureNode',
    'softwareSystemInstance',
    'containerInstance',
    'healthCheck',
    'default',
    'location',
    'status',
    'owner',
])

// Directives that start opaque pass-through blocks
const OPAQUE_DIRECTIVES = new Set([
    '!script',
    '!docs',
    '!adrs',
    '!include',
    '!const',
    '!var',
    '!element',
    '!relationship',
    // Workspace-level configuration directives — consume whole line, no-op
    '!identifiers',
    '!impliedRelationships',
    '!extend',
    '!plugin',
])

export interface LexerError {
    message: string
    line: number
    column: number
}

export interface LexResult {
    tokens: Token[]
    errors: LexerError[]
}

/**
 * The consume-one escape rule in one place: the step length at position `i`
 * inside a quoted string is 2 when a backslash begins one of the two real
 * escapes (`\"` or `\n`), else 1 — a backslash before anything else is a
 * literal consumed alone. readString (in modern mode) and scanQuotedString
 * both step with this. Legacy mode (TEA-167) uses escapeStepLegacy in
 * readString only; scanQuotedString always applies the Structurizr rule.
 */
export function escapeStep(input: string, i: number): 1 | 2 {
    return input[i] === '\\' && (input[i + 1] === '"' || input[i + 1] === 'n') ? 2 : 1
}

/** The JSON-style rule c4hero used before TEA-163: `\\`, `\"`, `\n` and `\t`
 *  are all two-character escapes. Only applied to files detected as legacy. */
function escapeStepLegacy(input: string, i: number): 1 | 2 {
    const n = input[i + 1]
    return input[i] === '\\' && (n === '\\' || n === '"' || n === 'n' || n === 't') ? 2 : 1
}

export interface LexOptions {
    /** Decode `\\` and `\t` as well (files saved by pre-TEA-163 c4hero). */
    legacyEscapes?: boolean
}

/**
 * Index just past the closing quote of the string literal opening at `start`
 * (which must point at the opening `"`), or `input.length` if unterminated.
 * Exported so non-tokenizing scanners (extractDsl in ai/dsl.ts) share the
 * escape rule instead of hand-mirroring it.
 */
export function scanQuotedString(input: string, start: number): number {
    let i = start + 1
    while (i < input.length && input[i] !== '"') {
        i += escapeStep(input, i)
    }
    return i < input.length ? i + 1 : input.length
}

export function lex(input: string, opts: LexOptions = {}): LexResult {
    const legacy = opts.legacyEscapes === true
    const step = legacy ? escapeStepLegacy : escapeStep
    const tokens: Token[] = []
    const errors: LexerError[] = []
    let pos = 0
    let line = 1
    let column = 1

    function peek(): string {
        return pos < input.length ? input[pos] : '\0'
    }

    function peekAt(offset: number): string {
        const idx = pos + offset
        return idx < input.length ? input[idx] : '\0'
    }

    function advance(): string {
        const ch = input[pos]
        pos++
        if (ch === '\n') {
            line++
            column = 1
        } else {
            column++
        }
        return ch
    }

    function skipWhitespaceExceptNewline(): void {
        while (pos < input.length) {
            const ch = input[pos]
            if (ch === ' ' || ch === '\t' || ch === '\r') {
                advance()
            } else {
                break
            }
        }
    }

    function readString(): Token {
        const startLine = line
        const startCol = column
        advance() // consume opening "
        let value = ''
        while (pos < input.length && peek() !== '"') {
            // Mirror Structurizr's tokenizer exactly (structurizr-java 5.0.2):
            // `\"` and `\n` are the only escapes; `\\` is NOT collapsed and
            // `\t` is not an escape. On a miss, only the backslash itself is
            // consumed — the next char is re-examined, because it may start
            // an escape of its own (`a\\"b` is literal-\ then \" → `a\"b`).
            // escapeStep is the single home of that rule; consuming two chars
            // here is what made c4hero disagree with every other Structurizr
            // tool on backslash-heavy values. Files saved by pre-TEA-163
            // c4hero (`\\`, `\t`) are decoded when `legacy` is set; see
            // escapeStepLegacy.
            if (step(input, pos) === 2) {
                const escaped = peekAt(1)
                advance()
                advance()
                // `\"` and `\\` decode to themselves; only n and t change.
                value += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : escaped
            } else {
                value += advance()
            }
        }
        if (pos < input.length) {
            advance() // consume closing "
        } else {
            errors.push({
                message: 'Unterminated string literal',
                line: startLine,
                column: startCol,
            })
        }
        return { type: 'STRING', value, line: startLine, column: startCol }
    }

    function readWord(): Token {
        const startLine = line
        const startCol = column
        let value = ''

        // Handle directive words starting with !
        if (peek() === '!') {
            value += advance()
        }

        while (pos < input.length) {
            const ch = peek()
            if (/[a-zA-Z0-9_]/.test(ch)) {
                value += advance()
            } else {
                break
            }
        }

        // Every `!` directive is opaque: the rest of the line is its argument
        // and travels with the keyword so the parser can preserve it verbatim
        // (TEA-325). The named set documents the ones Structurizr defines.
        if (value.startsWith('!') || OPAQUE_DIRECTIVES.has(value)) {
            // Read the rest of the line as part of the value
            let rest = ''
            while (pos < input.length && peek() !== '\n') {
                rest += advance()
            }
            return { type: 'KEYWORD', value: value + rest, line: startLine, column: startCol }
        }

        const type = KEYWORDS.has(value) ? 'KEYWORD' : 'IDENTIFIER'
        return { type, value, line: startLine, column: startCol }
    }

    function readNumber(): Token {
        const startLine = line
        const startCol = column
        let value = ''
        while (pos < input.length && /[0-9]/.test(peek())) {
            value += advance()
        }
        return { type: 'NUMBER', value, line: startLine, column: startCol }
    }

    function readHexValue(): Token {
        const startLine = line
        const startCol = column
        let value = ''
        value += advance() // consume #
        while (pos < input.length && /[0-9a-fA-F]/.test(peek())) {
            value += advance()
        }
        return { type: 'IDENTIFIER', value, line: startLine, column: startCol }
    }

    function readLineComment(): Token {
        const startLine = line
        const startCol = column
        let value = ''
        // consume // or #
        if (peek() === '#') {
            value += advance()
        } else {
            value += advance() // first /
            value += advance() // second /
        }
        while (pos < input.length && peek() !== '\n') {
            value += advance()
        }
        return { type: 'COMMENT', value, line: startLine, column: startCol }
    }

    function readBlockComment(): Token {
        const startLine = line
        const startCol = column
        let value = ''
        value += advance() // /
        value += advance() // *
        while (pos < input.length) {
            if (peek() === '*' && peekAt(1) === '/') {
                value += advance() // *
                value += advance() // /
                break
            }
            value += advance()
        }
        if (!value.endsWith('*/')) {
            errors.push({
                message: 'Unterminated block comment',
                line: startLine,
                column: startCol,
            })
        }
        return { type: 'COMMENT', value, line: startLine, column: startCol }
    }

    /** Whether the last token opened an `include`/`exclude` statement (the
     *  first word of its line), so the rest of the line may hold expressions. */
    let statementLine = false

    /** On an `include`/`exclude` line, read an unquoted word that is an
     *  expression (`element.tag==A,B`, `->api->`) as one token, as
     *  Structurizr splits the line on whitespace. Its characters (`,`, `!`,
     *  `[`, `&`) mean nothing to the other rules, so read one by one they
     *  were dropped as errors and the expression was lost (TEA-326). */
    function readExpressionWord(): Token | undefined {
        let end = pos
        while (end < input.length && !/\s/.test(input[end]) && input[end] !== '"') end++
        const word = input.slice(pos, end)
        if (/[{}]/.test(word) || word.startsWith('//') || word.startsWith('#')) return undefined
        if (!/==|!=|->|&&|\|\|/.test(word)) return undefined
        const startLine = line
        const startCol = column
        while (pos < end) advance()
        return { type: 'EXPRESSION', value: word, line: startLine, column: startCol }
    }

    while (pos < input.length) {
        skipWhitespaceExceptNewline()
        if (pos >= input.length) break

        const ch = peek()
        const startLine = line
        const startCol = column

        if (ch === '\n') {
            advance()
            statementLine = false
            tokens.push({ type: 'NEWLINE', value: '\n', line: startLine, column: startCol })
            continue
        }

        if (statementLine && ch !== '"') {
            const expression = readExpressionWord()
            if (expression) {
                tokens.push(expression)
                continue
            }
        }

        if (ch === '"') {
            tokens.push(readString())
            continue
        }

        if (ch === '{') {
            advance()
            tokens.push({ type: 'LBRACE', value: '{', line: startLine, column: startCol })
            continue
        }

        if (ch === '}') {
            advance()
            tokens.push({ type: 'RBRACE', value: '}', line: startLine, column: startCol })
            continue
        }

        if (ch === '=') {
            advance()
            tokens.push({ type: 'EQUALS', value: '=', line: startLine, column: startCol })
            continue
        }

        if (ch === '*') {
            advance()
            tokens.push({ type: 'STAR', value: '*', line: startLine, column: startCol })
            continue
        }

        if (ch === '.') {
            // The dot separates the segments of a hierarchical (qualified)
            // identifier — `mpng.gatewayApi`, `pathways.navigatorApi.jwksController` —
            // and also appears in `element.type==X` / `element.parent==X`
            // expressions inside `include` / `exclude` statements. It stays a
            // standalone token: the parser joins segments via readQualifiedRef()
            // and tells the two forms apart by looking ahead for `==`.
            advance()
            tokens.push({ type: 'DOT', value: '.', line: startLine, column: startCol })
            continue
        }

        if (ch === '-' && peekAt(1) === '>') {
            advance()
            advance()
            tokens.push({ type: 'ARROW', value: '->', line: startLine, column: startCol })
            continue
        }

        if (ch === '/' && peekAt(1) === '/') {
            tokens.push(readLineComment())
            continue
        }

        if (ch === '/' && peekAt(1) === '*') {
            tokens.push(readBlockComment())
            continue
        }

        if (ch === '#') {
            // Distinguish hex color values (#ffffff) from # comments
            const nextCh = peekAt(1)
            if (/[0-9a-fA-F]/.test(nextCh)) {
                // Hex color value — read as identifier
                tokens.push(readHexValue())
            } else {
                tokens.push(readLineComment())
            }
            continue
        }

        if (/[0-9]/.test(ch)) {
            tokens.push(readNumber())
            continue
        }

        if (/[a-zA-Z_!]/.test(ch)) {
            const previous = tokens[tokens.length - 1]
            const word = readWord()
            tokens.push(word)
            const startsStatement = !previous || previous.type === 'NEWLINE' || previous.type === 'LBRACE'
            if (word.type === 'KEYWORD' && (word.value === 'include' || word.value === 'exclude') && startsStatement) {
                statementLine = true
            }
            continue
        }

        // Unknown character — skip and report
        errors.push({
            message: `Unexpected character: '${ch}'`,
            line: startLine,
            column: startCol,
        })
        advance()
    }

    tokens.push({ type: 'EOF', value: '', line, column })
    return { tokens, errors }
}
