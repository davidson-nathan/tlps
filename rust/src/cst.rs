use crate::{lexer, Error, Lexeme, LexemeKind, Limits, Span};

#[derive(Clone, Debug)]
enum Node {
    Token(Lexeme),
    Syntax {
        kind: SyntaxKind,
        children: Vec<Node>,
    },
    Missing {
        expected: &'static str,
        span: Span,
    },
    Group {
        kind: GroupKind,
        open: Lexeme,
        children: Vec<Node>,
        close: Option<Lexeme>,
        missing: Option<(char, Span)>,
    },
    Error(Lexeme),
    RawError {
        bytes: String,
        span: Span,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum SyntaxKind {
    Document,
    ConstantDeclaration,
    StructDeclaration,
    TypeDeclaration,
    EnumDeclaration,
    DefaultDeclaration,
    StructField,
    EnumMember,
    TypeExpression,
    ValueExpression,
    ObjectEntry,
    StructEntry,
    ArrayValue,
    ObjectValue,
    StructValue,
    TypeArguments,
    ErrorRecovery,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum GroupKind {
    ArrayValue,
    MapValue,
    StructBody,
    EnumBody,
    StructValue,
    TypeArguments,
}

#[derive(Clone, Debug)]
struct GroupBuilder {
    open: Lexeme,
    expected: char,
    kind: GroupKind,
    children: Vec<Node>,
}

/// Private lossless syntax container. Missing delimiters are zero-width and
/// unexpected tokens remain attached as error nodes.
pub(crate) struct CstDocument {
    nodes: Vec<Node>,
    pub(crate) tokens: Vec<Lexeme>,
    lexical_error: Option<Error>,
}

pub(crate) struct CstProduction<'tree> {
    kind: SyntaxKind,
    children: &'tree [Node],
    eof_span: Span,
}

impl CstProduction<'_> {
    pub(crate) fn token_cursor(&self) -> CstTokenCursor<'_> {
        CstTokenCursor::new(self.children, self.eof_span)
    }

    pub(crate) fn keyword(&self) -> &'static str {
        match self.kind {
            SyntaxKind::ConstantDeclaration => "const",
            SyntaxKind::StructDeclaration => "struct",
            SyntaxKind::TypeDeclaration => "type",
            SyntaxKind::EnumDeclaration => "enum",
            SyntaxKind::DefaultDeclaration => "default",
            _ => "",
        }
    }
}

enum CursorEvent<'tree> {
    Visit(&'tree Node),
    Emit(&'tree Lexeme),
}

pub(crate) struct CstTokenCursor<'tree> {
    events: Vec<CursorEvent<'tree>>,
    eof_span: Span,
    eof_emitted: bool,
}

impl<'tree> CstTokenCursor<'tree> {
    fn new(children: &'tree [Node], eof_span: Span) -> Self {
        let events = children.iter().rev().map(CursorEvent::Visit).collect();
        Self {
            events,
            eof_span,
            eof_emitted: false,
        }
    }
}

impl Iterator for CstTokenCursor<'_> {
    type Item = Lexeme;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            match self.events.pop() {
                Some(CursorEvent::Emit(token)) => return Some(token.clone()),
                Some(CursorEvent::Visit(node)) => match node {
                    Node::Token(token) | Node::Error(token) => {
                        return Some(token.clone());
                    }
                    Node::Group {
                        open,
                        children,
                        close,
                        ..
                    } => {
                        if let Some(close) = close {
                            self.events.push(CursorEvent::Emit(close));
                        }
                        self.events
                            .extend(children.iter().rev().map(CursorEvent::Visit));
                        self.events.push(CursorEvent::Emit(open));
                    }
                    Node::Syntax { children, .. } => {
                        self.events
                            .extend(children.iter().rev().map(CursorEvent::Visit));
                    }
                    Node::Missing { .. } | Node::RawError { .. } => {}
                },
                None if !self.eof_emitted => {
                    self.eof_emitted = true;
                    return Some(Lexeme {
                        kind: LexemeKind::Eof,
                        raw: String::new(),
                        cooked: None,
                        span: self.eof_span,
                    });
                }
                None => return None,
            }
        }
    }
}

impl CstDocument {
    pub(crate) fn build(source: &str, limits: Limits) -> Self {
        let tokens = match lexer::lex_with_limits(source, limits) {
            Ok(tokens) => tokens,
            Err(error) => {
                return Self {
                    nodes: vec![Node::RawError {
                        bytes: source.to_owned(),
                        span: Span::new(0, source.len()),
                    }],
                    tokens: Vec::new(),
                    lexical_error: Some(error),
                };
            }
        };
        let mut roots = Vec::new();
        let mut stack: Vec<GroupBuilder> = Vec::new();
        let mut declaration_kind = None;
        let mut previous_significant: Option<Lexeme> = None;
        for (index, token) in tokens
            .iter()
            .enumerate()
            .filter(|(_, token)| token.kind != LexemeKind::Eof)
        {
            let next = tokens[index + 1..]
                .iter()
                .find(|candidate| !matches!(candidate.kind, LexemeKind::Trivia(_)));
            if !stack.is_empty() && is_declaration_keyword(token) && !is_object_key(next) {
                close_unterminated_groups(&mut roots, &mut stack, token.span.start);
            }
            if let LexemeKind::Punctuation(open @ ('{' | '[' | '<')) = token.kind {
                let kind = if open == '[' {
                    GroupKind::ArrayValue
                } else if open == '<' {
                    GroupKind::TypeArguments
                } else if stack.is_empty() && declaration_kind == Some("struct") {
                    GroupKind::StructBody
                } else if stack.is_empty() && declaration_kind == Some("enum") {
                    GroupKind::EnumBody
                } else if previous_significant
                    .as_ref()
                    .is_some_and(|previous| matches!(previous.kind, LexemeKind::Identifier))
                {
                    GroupKind::StructValue
                } else {
                    GroupKind::MapValue
                };
                stack.push(GroupBuilder {
                    open: token.clone(),
                    expected: match open {
                        '{' => '}',
                        '[' => ']',
                        '<' => '>',
                        _ => unreachable!(),
                    },
                    kind,
                    children: Vec::new(),
                });
                previous_significant = Some(token.clone());
                continue;
            }
            if stack.is_empty() {
                if let LexemeKind::Keyword = token.kind {
                    declaration_kind = Some(token.raw.as_str());
                }
            }
            if let LexemeKind::Punctuation(close @ ('}' | ']' | '>')) = token.kind {
                if stack.last().is_some_and(|group| group.expected == close) {
                    let group = stack.pop().expect("group checked above");
                    push_node(
                        &mut roots,
                        &mut stack,
                        Node::Group {
                            kind: group.kind,
                            open: group.open,
                            children: group.children,
                            close: Some(token.clone()),
                            missing: None,
                        },
                    );
                } else {
                    push_node(&mut roots, &mut stack, Node::Error(token.clone()));
                }
                previous_significant = Some(token.clone());
                continue;
            }
            push_node(&mut roots, &mut stack, Node::Token(token.clone()));
            if !matches!(token.kind, LexemeKind::Trivia(_)) {
                previous_significant = Some(token.clone());
            }
        }
        close_unterminated_groups(&mut roots, &mut stack, source.len());
        roots = wrap_declarations(roots);
        roots = decorate_nodes(roots);
        Self {
            nodes: roots,
            tokens,
            lexical_error: None,
        }
    }

    pub(crate) fn lexical_error(&self) -> Option<&Error> {
        self.lexical_error.as_ref()
    }

    pub(crate) fn preserves_source(&self, source: &str) -> bool {
        let mut reconstructed = String::new();
        emit(&self.nodes, &mut reconstructed);
        reconstructed == source
    }

    pub(crate) fn syntax_tokens(&self) -> Vec<Lexeme> {
        let mut tokens = Vec::new();
        flatten_tokens(&self.nodes, &mut tokens);
        if let Some(eof) = self
            .tokens
            .last()
            .filter(|token| token.kind == LexemeKind::Eof)
        {
            tokens.push(eof.clone());
        }
        tokens
    }

    pub(crate) fn declaration_productions(
        &self,
        eof_span: Span,
    ) -> Result<Vec<CstProduction<'_>>, Lexeme> {
        let Some(Node::Syntax {
            kind: SyntaxKind::Document,
            children,
        }) = self.nodes.first()
        else {
            return Ok(Vec::new());
        };
        let mut declarations = Vec::new();
        for node in children {
            match node {
                Node::Syntax {
                    kind:
                        kind @ (SyntaxKind::ConstantDeclaration
                        | SyntaxKind::StructDeclaration
                        | SyntaxKind::TypeDeclaration
                        | SyntaxKind::EnumDeclaration
                        | SyntaxKind::DefaultDeclaration),
                    children,
                } => {
                    declarations.push(CstProduction {
                        kind: *kind,
                        children,
                        eof_span,
                    });
                }
                other => {
                    let mut tokens = Vec::new();
                    flatten_tokens(std::slice::from_ref(other), &mut tokens);
                    if let Some(token) = tokens
                        .into_iter()
                        .find(|token| !matches!(token.kind, LexemeKind::Trivia(_)))
                    {
                        return Err(token);
                    }
                }
            }
        }
        Ok(declarations)
    }

    #[cfg(test)]
    fn missing_token_count(&self) -> usize {
        count_missing(&self.nodes)
    }

    #[cfg(test)]
    fn missing_tokens(&self) -> Vec<(String, Span)> {
        let mut tokens = Vec::new();
        collect_missing(&self.nodes, &mut tokens);
        tokens
    }

    #[cfg(test)]
    fn error_tokens(&self) -> Vec<Lexeme> {
        let mut tokens = Vec::new();
        collect_errors(&self.nodes, &mut tokens);
        tokens
    }

    #[cfg(test)]
    fn syntax_count(&self, expected: SyntaxKind) -> usize {
        count_syntax(&self.nodes, expected)
    }

    #[cfg(test)]
    fn group_count(&self, expected: GroupKind) -> usize {
        count_groups(&self.nodes, expected)
    }
}

fn push_node(roots: &mut Vec<Node>, stack: &mut [GroupBuilder], node: Node) {
    if let Some(parent) = stack.last_mut() {
        parent.children.push(node);
    } else {
        roots.push(node);
    }
}

fn is_declaration_keyword(token: &Lexeme) -> bool {
    token.kind == LexemeKind::Keyword
        && matches!(
            token.raw.as_str(),
            "const" | "struct" | "type" | "enum" | "default"
        )
}

fn is_object_key(next: Option<&Lexeme>) -> bool {
    next.is_some_and(|token| matches!(token.kind, LexemeKind::Punctuation(':' | '=')))
}

fn close_unterminated_groups(roots: &mut Vec<Node>, stack: &mut Vec<GroupBuilder>, offset: usize) {
    while let Some(group) = stack.pop() {
        let node = Node::Group {
            kind: group.kind,
            open: group.open,
            children: group.children,
            close: None,
            missing: Some((group.expected, Span::new(offset, offset))),
        };
        push_node(roots, stack, node);
    }
}

fn emit(nodes: &[Node], output: &mut String) {
    for node in nodes {
        match node {
            Node::Token(token) | Node::Error(token) => output.push_str(&token.raw),
            Node::Missing { expected, span } => {
                let _missing = (expected, span);
            }
            Node::Group {
                kind,
                open,
                children,
                close,
                missing,
            } => {
                let _group_kind = kind;
                output.push_str(&open.raw);
                emit(children, output);
                if let Some(close) = close {
                    output.push_str(&close.raw);
                }
                if let Some((expected, span)) = missing {
                    if span.start != span.end {
                        output.push(*expected);
                    }
                }
            }
            Node::Syntax { kind, children } => {
                let _syntax_kind = kind;
                emit(children, output);
            }
            Node::RawError { bytes, span } => {
                let _source_span = span;
                output.push_str(bytes);
            }
        }
    }
}

fn flatten_tokens(nodes: &[Node], output: &mut Vec<Lexeme>) {
    for node in nodes {
        match node {
            Node::Token(token) | Node::Error(token) => output.push(token.clone()),
            Node::Group {
                open,
                children,
                close,
                ..
            } => {
                output.push(open.clone());
                flatten_tokens(children, output);
                if let Some(close) = close {
                    output.push(close.clone());
                }
            }
            Node::Syntax { children, .. } => flatten_tokens(children, output),
            Node::Missing { .. } => {}
            Node::RawError { .. } => {}
        }
    }
}

#[cfg(test)]
fn count_missing(nodes: &[Node]) -> usize {
    nodes
        .iter()
        .map(|node| match node {
            Node::Group {
                children, missing, ..
            } => usize::from(missing.is_some()) + count_missing(children),
            Node::Missing { .. } => 1,
            Node::Syntax { children, .. } => count_missing(children),
            _ => 0,
        })
        .sum()
}

#[cfg(test)]
fn collect_missing(nodes: &[Node], output: &mut Vec<(String, Span)>) {
    for node in nodes {
        match node {
            Node::Group {
                children, missing, ..
            } => {
                if let Some((expected, span)) = missing {
                    output.push((expected.to_string(), *span));
                }
                collect_missing(children, output);
            }
            Node::Missing { expected, span } => output.push((expected.to_string(), *span)),
            Node::Syntax { children, .. } => collect_missing(children, output),
            _ => {}
        }
    }
}

#[cfg(test)]
fn collect_errors(nodes: &[Node], output: &mut Vec<Lexeme>) {
    for node in nodes {
        match node {
            Node::Error(token) => output.push(token.clone()),
            Node::Group { children, .. } | Node::Syntax { children, .. } => {
                collect_errors(children, output);
            }
            _ => {}
        }
    }
}

#[cfg(test)]
fn count_syntax(nodes: &[Node], expected: SyntaxKind) -> usize {
    nodes
        .iter()
        .map(|node| match node {
            Node::Syntax { kind, children } => {
                usize::from(*kind == expected) + count_syntax(children, expected)
            }
            Node::Group { children, .. } => count_syntax(children, expected),
            _ => 0,
        })
        .sum()
}

#[cfg(test)]
fn count_groups(nodes: &[Node], expected: GroupKind) -> usize {
    nodes
        .iter()
        .map(|node| match node {
            Node::Group { kind, children, .. } => {
                usize::from(*kind == expected) + count_groups(children, expected)
            }
            Node::Syntax { children, .. } => count_groups(children, expected),
            _ => 0,
        })
        .sum()
}

fn wrap_declarations(nodes: Vec<Node>) -> Vec<Node> {
    let mut document = Vec::new();
    let mut declaration = Vec::new();
    let mut kind = None;
    for node in nodes {
        let next_kind = match &node {
            Node::Token(token) if token.kind == LexemeKind::Keyword => match token.raw.as_str() {
                "const" => Some(SyntaxKind::ConstantDeclaration),
                "struct" => Some(SyntaxKind::StructDeclaration),
                "type" => Some(SyntaxKind::TypeDeclaration),
                "enum" => Some(SyntaxKind::EnumDeclaration),
                "default" => Some(SyntaxKind::DefaultDeclaration),
                _ => None,
            },
            _ => None,
        };
        if let Some(next_kind) = next_kind {
            if let Some(previous_kind) = kind.replace(next_kind) {
                document.push(Node::Syntax {
                    kind: previous_kind,
                    children: std::mem::take(&mut declaration),
                });
            }
            declaration.push(node);
        } else if kind.is_some() {
            declaration.push(node);
        } else {
            document.push(Node::Syntax {
                kind: SyntaxKind::ErrorRecovery,
                children: vec![node],
            });
        }
    }
    if let Some(kind) = kind {
        document.push(Node::Syntax {
            kind,
            children: declaration,
        });
    }
    vec![Node::Syntax {
        kind: SyntaxKind::Document,
        children: document,
    }]
}

fn decorate_nodes(nodes: Vec<Node>) -> Vec<Node> {
    nodes.into_iter().map(decorate_node).collect()
}

fn decorate_new_items(nodes: Vec<Node>) -> Vec<Node> {
    nodes
        .into_iter()
        .map(|node| match node {
            Node::Syntax { kind, children } => Node::Syntax {
                kind,
                children: decorate_production(kind, children),
            },
            other => other,
        })
        .collect()
}

fn decorate_node(node: Node) -> Node {
    match node {
        Node::Group {
            kind,
            open,
            children,
            close,
            missing,
        } => {
            let children = decorate_nodes(children);
            if matches!(kind, GroupKind::StructBody | GroupKind::EnumBody) {
                let item_kind = if kind == GroupKind::StructBody {
                    SyntaxKind::StructField
                } else {
                    SyntaxKind::EnumMember
                };
                let children = decorate_new_items(split_body_items(children, item_kind));
                Node::Group {
                    kind,
                    open,
                    children,
                    close,
                    missing,
                }
            } else {
                let item_kind = match kind {
                    GroupKind::ArrayValue => Some(SyntaxKind::ValueExpression),
                    GroupKind::MapValue => Some(SyntaxKind::ObjectEntry),
                    GroupKind::StructValue => Some(SyntaxKind::StructEntry),
                    GroupKind::TypeArguments => Some(SyntaxKind::TypeExpression),
                    GroupKind::StructBody | GroupKind::EnumBody => None,
                };
                let mut children = item_kind.map_or(children.clone(), |item_kind| {
                    decorate_new_items(split_delimited_items(children, item_kind))
                });
                if kind == GroupKind::TypeArguments {
                    let incomplete = children
                        .iter()
                        .rev()
                        .find(|node| !is_trivia_node(node))
                        .map_or(true, |node| {
                            significant_kind(node) == Some(LexemeKind::Punctuation(','))
                        });
                    if incomplete {
                        let offset = close.as_ref().map_or_else(
                            || missing.map_or(open.span.end, |(_, span)| span.start),
                            |token| token.span.start,
                        );
                        children.push(Node::Missing {
                            expected: "type expression",
                            span: Span::new(offset, offset),
                        });
                    }
                }
                let syntax_kind = match kind {
                    GroupKind::ArrayValue => SyntaxKind::ArrayValue,
                    GroupKind::MapValue => SyntaxKind::ObjectValue,
                    GroupKind::StructValue => SyntaxKind::StructValue,
                    GroupKind::TypeArguments => SyntaxKind::TypeArguments,
                    GroupKind::StructBody | GroupKind::EnumBody => unreachable!(),
                };
                Node::Syntax {
                    kind: syntax_kind,
                    children: vec![Node::Group {
                        kind,
                        open,
                        children,
                        close,
                        missing,
                    }],
                }
            }
        }
        Node::Syntax { kind, children } => {
            let children = decorate_nodes(children);
            Node::Syntax {
                kind,
                children: decorate_production(kind, children),
            }
        }
        other => other,
    }
}

fn split_body_items(nodes: Vec<Node>, kind: SyntaxKind) -> Vec<Node> {
    let mut items = Vec::new();
    let mut current = Vec::new();
    let mut remaining = nodes.into_iter().peekable();
    while let Some(node) = remaining.next() {
        let next = remaining
            .clone()
            .find(|candidate| !is_trivia_node(candidate))
            .and_then(|candidate| significant_kind(&candidate));
        let starts_item = is_item_start(&node, kind)
            && current.iter().any(|item| !is_trivia_node(item))
            && is_body_item_boundary(&current, next);
        if starts_item {
            let mut leading = Vec::new();
            while current.last().is_some_and(is_trivia_node) {
                leading.push(current.pop().unwrap());
            }
            items.push(Node::Syntax {
                kind,
                children: std::mem::take(&mut current),
            });
            leading.reverse();
            current = leading;
        }
        let end_item = matches!(
            &node,
            Node::Token(Lexeme {
                kind: LexemeKind::Punctuation(';'),
                ..
            })
        );
        current.push(node);
        if end_item && current.iter().any(|item| !is_trivia_node(item)) {
            items.push(Node::Syntax {
                kind,
                children: std::mem::take(&mut current),
            });
        }
    }
    if current.iter().any(|item| !is_trivia_node(item)) {
        items.push(Node::Syntax {
            kind,
            children: current,
        });
    } else {
        items.extend(current.into_iter().map(|node| Node::Syntax {
            kind: SyntaxKind::ErrorRecovery,
            children: vec![node],
        }));
    }
    items
}

fn split_delimited_items(nodes: Vec<Node>, kind: SyntaxKind) -> Vec<Node> {
    let mut items = Vec::new();
    let mut current = Vec::new();
    let mut remaining = nodes.into_iter().peekable();
    while let Some(node) = remaining.next() {
        let is_comma = matches!(
            &node,
            Node::Token(Lexeme {
                kind: LexemeKind::Punctuation(','),
                ..
            })
        );
        let following = remaining
            .clone()
            .find(|candidate| !is_trivia_node(candidate))
            .and_then(|candidate| significant_kind(&candidate));
        if !is_comma
            && current.iter().any(|item| !is_trivia_node(item))
            && is_delimited_item_boundary(&current, &node, following, kind)
        {
            let offset = node_span(&node).map_or(0, |span| span.start);
            current.push(Node::Missing {
                expected: ",",
                span: Span::new(offset, offset),
            });
            items.push(Node::Syntax {
                kind,
                children: std::mem::take(&mut current),
            });
        }
        current.push(node);
        if is_comma && current.iter().any(|item| !is_trivia_node(item)) {
            items.push(Node::Syntax {
                kind,
                children: std::mem::take(&mut current),
            });
        }
    }
    if current.iter().any(|item| !is_trivia_node(item)) {
        items.push(Node::Syntax {
            kind,
            children: current,
        });
    } else {
        items.extend(current.into_iter().map(|node| Node::Syntax {
            kind: SyntaxKind::ErrorRecovery,
            children: vec![node],
        }));
    }
    items
}

fn is_delimited_item_boundary(
    current: &[Node],
    candidate: &Node,
    following: Option<LexemeKind>,
    kind: SyntaxKind,
) -> bool {
    let previous = current
        .iter()
        .rev()
        .find(|node| !is_trivia_node(node))
        .and_then(significant_kind);
    let previous_complete = matches!(
        previous,
        Some(
            LexemeKind::Identifier
                | LexemeKind::String
                | LexemeKind::Number
                | LexemeKind::Keyword
                | LexemeKind::Punctuation('}')
                | LexemeKind::Punctuation(']')
        )
    );
    if !previous_complete {
        return false;
    }
    match kind {
        SyntaxKind::ValueExpression => matches!(
            candidate,
            Node::Token(Lexeme {
                kind: LexemeKind::Identifier
                    | LexemeKind::Keyword
                    | LexemeKind::String
                    | LexemeKind::Number,
                ..
            }) | Node::Syntax {
                kind: SyntaxKind::ArrayValue | SyntaxKind::ObjectValue | SyntaxKind::StructValue,
                ..
            }
        ),
        SyntaxKind::ObjectEntry => {
            is_item_start(candidate, SyntaxKind::StructField)
                && following == Some(LexemeKind::Punctuation(':'))
        }
        SyntaxKind::StructEntry => {
            is_item_start(candidate, SyntaxKind::StructField)
                && following == Some(LexemeKind::Punctuation('='))
        }
        SyntaxKind::TypeExpression => matches!(
            candidate,
            Node::Token(Lexeme {
                kind: LexemeKind::Identifier | LexemeKind::Keyword,
                ..
            })
        ),
        _ => false,
    }
}

fn node_span(node: &Node) -> Option<Span> {
    match node {
        Node::Token(token) | Node::Error(token) => Some(token.span),
        Node::Group { open, .. } => Some(open.span),
        Node::Missing { span, .. } => Some(*span),
        Node::Syntax { children, .. } => children.iter().find_map(node_span),
        Node::RawError { span, .. } => Some(*span),
    }
}

fn decorate_production(kind: SyntaxKind, mut children: Vec<Node>) -> Vec<Node> {
    let mut ranges = Vec::new();
    match kind {
        SyntaxKind::ConstantDeclaration => {
            let equal = find_punctuation(&children, '=');
            let colon = find_punctuation(&children, ':')
                .filter(|index| equal.map_or(true, |eq| *index < eq));
            if let Some(colon) = colon {
                let end = equal
                    .or_else(|| find_punctuation_after(&children, ';', colon + 1))
                    .unwrap_or(children.len());
                ranges.push((colon + 1, end, SyntaxKind::TypeExpression));
            }
            if let Some(equal) = equal {
                let end =
                    find_punctuation_after(&children, ';', equal + 1).unwrap_or(children.len());
                ranges.push((equal + 1, end, SyntaxKind::ValueExpression));
            }
        }
        SyntaxKind::StructField => {
            let colon = find_punctuation(&children, ':');
            let equal = find_punctuation(&children, '=');
            if let Some(colon) = colon {
                let end = equal
                    .or_else(|| find_punctuation_after(&children, ';', colon + 1))
                    .unwrap_or(children.len());
                ranges.push((colon + 1, end, SyntaxKind::TypeExpression));
            }
            if let Some(equal) = equal {
                let end =
                    find_punctuation_after(&children, ';', equal + 1).unwrap_or(children.len());
                ranges.push((equal + 1, end, SyntaxKind::ValueExpression));
            }
        }
        SyntaxKind::EnumMember => {
            if let Some(equal) = find_punctuation(&children, '=') {
                let end =
                    find_punctuation_after(&children, ';', equal + 1).unwrap_or(children.len());
                ranges.push((equal + 1, end, SyntaxKind::ValueExpression));
            }
        }
        SyntaxKind::ObjectEntry => {
            if let Some(colon) = find_punctuation(&children, ':') {
                let end =
                    find_punctuation_after(&children, ',', colon + 1).unwrap_or(children.len());
                ranges.push((colon + 1, end, SyntaxKind::ValueExpression));
            }
        }
        SyntaxKind::StructEntry => {
            if let Some(equal) = find_punctuation(&children, '=') {
                let end =
                    find_punctuation_after(&children, ',', equal + 1).unwrap_or(children.len());
                ranges.push((equal + 1, end, SyntaxKind::ValueExpression));
            }
        }
        SyntaxKind::TypeDeclaration => {
            if let Some(equal) = find_punctuation(&children, '=') {
                let end =
                    find_punctuation_after(&children, ';', equal + 1).unwrap_or(children.len());
                ranges.push((equal + 1, end, SyntaxKind::TypeExpression));
            }
        }
        SyntaxKind::EnumDeclaration => {
            if let (Some(colon), Some(body)) = (
                find_punctuation(&children, ':'),
                children.iter().position(|node| {
                    matches!(
                        node,
                        Node::Group {
                            kind: GroupKind::EnumBody,
                            ..
                        }
                    )
                }),
            ) {
                ranges.push((colon + 1, body, SyntaxKind::TypeExpression));
            }
        }
        _ => {}
    }
    ranges.sort_by_key(|(start, _, _)| std::cmp::Reverse(*start));
    for (start, end, node_kind) in ranges {
        if start < end && end <= children.len() {
            let suffix = children.split_off(end);
            let expression = children.split_off(start);
            children.push(Node::Syntax {
                kind: node_kind,
                children: expression,
            });
            children.extend(suffix);
        }
    }
    add_required_markers(kind, &mut children);
    children
}

fn add_required_markers(kind: SyntaxKind, children: &mut Vec<Node>) {
    let mut missing = Vec::new();
    let mut require_separator = |punctuation: char, expected: &'static str, offset: usize| {
        if find_punctuation(children, punctuation).is_none() {
            missing.push(Node::Missing {
                expected,
                span: Span::new(offset, offset),
            });
        }
    };
    match kind {
        SyntaxKind::ConstantDeclaration => {
            let name_end = declaration_name_end(children);
            if let Some(name_end) = name_end {
                require_separator('=', "=", name_end);
            }
            if find_punctuation(children, '=').is_some()
                && !has_nontrivia_production(children, SyntaxKind::ValueExpression)
            {
                let at = punctuation_end(children, '=').unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: "value",
                    span: Span::new(at, at),
                });
            }
        }
        SyntaxKind::TypeDeclaration => {
            if let Some(name_end) = declaration_name_end(children) {
                require_separator('=', "=", name_end);
            }
            if find_punctuation(children, '=').is_some()
                && !has_nontrivia_production(children, SyntaxKind::TypeExpression)
            {
                let at = punctuation_end(children, '=').unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: "type",
                    span: Span::new(at, at),
                });
            }
        }
        SyntaxKind::EnumDeclaration => {
            if let Some(name_end) = declaration_name_end(children) {
                require_separator(':', ":", name_end);
            }
            if find_punctuation(children, ':').is_some()
                && !has_nontrivia_production(children, SyntaxKind::TypeExpression)
            {
                let at = punctuation_end(children, ':').unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: "underlying type",
                    span: Span::new(at, at),
                });
            }
        }
        SyntaxKind::StructDeclaration => {
            if !children.iter().any(|node| {
                matches!(
                    node,
                    Node::Group {
                        kind: GroupKind::StructBody,
                        ..
                    }
                )
            }) {
                let at = declaration_name_end(children).unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: "{",
                    span: Span::new(at, at),
                });
            }
        }
        SyntaxKind::DefaultDeclaration => {
            if declaration_name_end(children).is_none() {
                let at = last_end(children);
                missing.push(Node::Missing {
                    expected: "identifier",
                    span: Span::new(at, at),
                });
            }
        }
        SyntaxKind::StructField => {
            if find_punctuation(children, ':').is_none()
                && find_punctuation(children, '=').is_none()
            {
                let at = first_name_end(children).unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: ": or =",
                    span: Span::new(at, at),
                });
            }
            if let Some(separator) = [':', '=']
                .into_iter()
                .find(|separator| find_punctuation(children, *separator).is_some())
            {
                let production = if separator == ':' {
                    SyntaxKind::TypeExpression
                } else {
                    SyntaxKind::ValueExpression
                };
                if !has_nontrivia_production(children, production) {
                    let at =
                        punctuation_end(children, separator).unwrap_or_else(|| last_end(children));
                    missing.push(Node::Missing {
                        expected: if separator == ':' { "type" } else { "value" },
                        span: Span::new(at, at),
                    });
                }
            }
        }
        SyntaxKind::EnumMember => {
            let at = first_name_end(children).unwrap_or_else(|| last_end(children));
            require_separator('=', "=", at);
            if find_punctuation(children, '=').is_some()
                && !has_nontrivia_production(children, SyntaxKind::ValueExpression)
            {
                let at = punctuation_end(children, '=').unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: "value",
                    span: Span::new(at, at),
                });
            }
            if find_punctuation(children, ';').is_none() {
                let at = last_end(children);
                missing.push(Node::Missing {
                    expected: ";",
                    span: Span::new(at, at),
                });
            }
        }
        SyntaxKind::ObjectEntry => {
            let at = first_name_end(children).unwrap_or_else(|| last_end(children));
            require_separator(':', ":", at);
            if find_punctuation(children, ':').is_some()
                && !has_nontrivia_production(children, SyntaxKind::ValueExpression)
            {
                let at = punctuation_end(children, ':').unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: "value",
                    span: Span::new(at, at),
                });
            }
        }
        SyntaxKind::StructEntry => {
            let at = first_name_end(children).unwrap_or_else(|| last_end(children));
            require_separator('=', "=", at);
            if find_punctuation(children, '=').is_some()
                && !has_nontrivia_production(children, SyntaxKind::ValueExpression)
            {
                let at = punctuation_end(children, '=').unwrap_or_else(|| last_end(children));
                missing.push(Node::Missing {
                    expected: "value",
                    span: Span::new(at, at),
                });
            }
        }
        _ => {}
    }
    children.extend(missing);
}

fn has_nontrivia_production(nodes: &[Node], expected: SyntaxKind) -> bool {
    nodes.iter().any(|node| match node {
        Node::Syntax { kind, children } if *kind == expected => {
            children.iter().any(has_significant_node)
        }
        _ => false,
    })
}

fn has_significant_node(node: &Node) -> bool {
    match node {
        Node::Token(token) | Node::Error(token) => !matches!(token.kind, LexemeKind::Trivia(_)),
        Node::Group { .. } => true,
        Node::Syntax { children, .. } => children.iter().any(has_significant_node),
        Node::Missing { .. } | Node::RawError { .. } => false,
    }
}

fn punctuation_end(nodes: &[Node], punctuation: char) -> Option<usize> {
    let index = find_punctuation(nodes, punctuation)?;
    node_span(&nodes[index]).map(|span| span.end)
}

fn declaration_name_end(nodes: &[Node]) -> Option<usize> {
    let mut significant = nodes
        .iter()
        .filter(|node| !is_trivia_node(node))
        .filter_map(node_span);
    significant.next()?;
    significant.next().map(|span| span.end)
}

fn first_name_end(nodes: &[Node]) -> Option<usize> {
    nodes.iter().find_map(|node| match node {
        Node::Token(Lexeme {
            kind: LexemeKind::Identifier | LexemeKind::String,
            span,
            ..
        }) => Some(span.end),
        _ => None,
    })
}

fn last_end(nodes: &[Node]) -> usize {
    nodes
        .iter()
        .rev()
        .find(|node| !is_trivia_node(node))
        .and_then(node_span)
        .map_or(0, |span| span.end)
}

fn find_punctuation(nodes: &[Node], punctuation: char) -> Option<usize> {
    nodes.iter().position(|node| {
        matches!(node, Node::Token(Lexeme {kind: LexemeKind::Punctuation(found), ..}) if *found == punctuation)
    })
}

fn find_punctuation_after(nodes: &[Node], punctuation: char, start: usize) -> Option<usize> {
    nodes.iter().enumerate().skip(start).find_map(|(index, node)| {
        matches!(node, Node::Token(Lexeme {kind: LexemeKind::Punctuation(found), ..}) if *found == punctuation)
            .then_some(index)
    })
}

fn is_body_item_boundary(current: &[Node], following: Option<LexemeKind>) -> bool {
    let previous = current
        .iter()
        .rev()
        .find(|node| !is_trivia_node(node))
        .and_then(significant_kind);
    let previous_is_complete = matches!(
        previous,
        Some(
            LexemeKind::Identifier
                | LexemeKind::String
                | LexemeKind::Number
                | LexemeKind::Punctuation('>')
                | LexemeKind::Punctuation('}')
                | LexemeKind::Punctuation(']')
        )
    );
    previous_is_complete
        && matches!(
            following,
            Some(LexemeKind::Punctuation(':') | LexemeKind::Punctuation('='))
        )
}

fn is_item_start(node: &Node, kind: SyntaxKind) -> bool {
    match node {
        Node::Token(token) => match kind {
            SyntaxKind::StructField => {
                matches!(token.kind, LexemeKind::Identifier | LexemeKind::String)
            }
            SyntaxKind::EnumMember => matches!(token.kind, LexemeKind::Identifier),
            _ => false,
        },
        _ => false,
    }
}

fn is_trivia_node(node: &Node) -> bool {
    matches!(
        node,
        Node::Token(Lexeme {
            kind: LexemeKind::Trivia(_),
            ..
        })
    )
}

fn significant_kind(node: &Node) -> Option<LexemeKind> {
    match node {
        Node::Token(token) => Some(token.kind.clone()),
        Node::Group { kind, .. } => Some(match kind {
            GroupKind::ArrayValue => LexemeKind::Punctuation(']'),
            GroupKind::MapValue | GroupKind::StructBody | GroupKind::EnumBody => {
                LexemeKind::Punctuation('}')
            }
            GroupKind::StructValue => LexemeKind::Punctuation('}'),
            GroupKind::TypeArguments => LexemeKind::Punctuation('>'),
        }),
        Node::Syntax { children, .. } => children.iter().rev().find_map(significant_kind),
        Node::Missing { .. } => None,
        Node::Error(token) => Some(token.kind.clone()),
        Node::RawError { .. } => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cst_reconstructs_valid_and_recovered_input_byte_for_byte() {
        for source in [
            "// comment\nconst x = {a: [1, 2]};\n",
            "const x = {a: [1, 2;\n",
            "const x = {a: 1;\n",
            "const x = }\n",
            "const x = \"unterminated\n",
        ] {
            let cst = CstDocument::build(source, Limits::default());
            assert!(cst.preserves_source(source));
        }
    }

    #[test]
    fn cst_inserts_zero_width_missing_delimiter_nodes_and_retains_errors() {
        let cst = CstDocument::build("const x = {a: [1;", Limits::default());
        assert_eq!(cst.missing_token_count(), 2);
        assert!(cst.preserves_source("const x = {a: [1;"));
        let cst = CstDocument::build("const x = }", Limits::default());
        assert!(cst.preserves_source("const x = }"));
    }

    #[test]
    fn grammar_declarations_and_bodies_have_distinct_private_nodes() {
        let source = "const a = [1]; const b = {key: S{field = \"v\"}}; struct S { field: string; }; type T = string; enum E: int32 { A = 1; }; default a;";
        let cst = CstDocument::build(source, Limits::default());
        assert!(cst.preserves_source(source));
        let tokens = cst.syntax_tokens();
        assert_eq!(
            tokens
                .iter()
                .filter(|token| token.kind != LexemeKind::Eof)
                .map(|token| token.raw.as_str())
                .collect::<String>(),
            source
        );
        assert_eq!(cst.syntax_count(SyntaxKind::Document), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::ConstantDeclaration), 2);
        assert_eq!(cst.syntax_count(SyntaxKind::StructDeclaration), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::TypeDeclaration), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::EnumDeclaration), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::DefaultDeclaration), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::StructField), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::EnumMember), 1);
        assert!(cst.syntax_count(SyntaxKind::TypeExpression) >= 3);
        assert!(cst.syntax_count(SyntaxKind::ValueExpression) >= 3);
        assert_eq!(cst.syntax_count(SyntaxKind::ObjectEntry), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::StructEntry), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::ArrayValue), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::ObjectValue), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::StructValue), 1);
        assert_eq!(cst.group_count(GroupKind::ArrayValue), 1);
        assert_eq!(cst.group_count(GroupKind::StructBody), 1);
        assert_eq!(cst.group_count(GroupKind::EnumBody), 1);
    }

    #[test]
    fn cst_splits_adjacent_fields_and_enum_members_without_semicolons() {
        let source = "struct S { first: string second: optional<string> } enum E: string { A = \"a\" B = \"b\" }";
        let cst = CstDocument::build(source, Limits::default());
        assert!(cst.preserves_source(source));
        assert_eq!(cst.syntax_count(SyntaxKind::StructField), 2);
        assert_eq!(cst.syntax_count(SyntaxKind::EnumMember), 2);
    }

    #[test]
    fn malformed_grammar_retains_recovery_nodes_and_zero_width_delimiters() {
        let source = "const a = [1 2 } ; struct S { field: string;";
        let cst = CstDocument::build(source, Limits::default());
        assert!(cst.preserves_source(source));
        assert!(cst.missing_token_count() >= 2);
        let stray = CstDocument::build("! const a = 1;", Limits::default());
        assert!(stray.syntax_count(SyntaxKind::ErrorRecovery) >= 1);
        assert!(stray.preserves_source("! const a = 1;"));
    }

    #[test]
    fn recovery_synchronizes_at_declaration_and_records_exact_missing_tokens() {
        let source = "const a = [1 2; const b = 3;";
        let cst = CstDocument::build(source, Limits::default());
        let missing = cst.missing_tokens();
        assert!(missing.contains(&(
            ",".into(),
            Span::new(source.find('2').unwrap(), source.find('2').unwrap())
        )));
        let next_decl = source.find("const b").unwrap();
        assert!(missing.contains(&("]".into(), Span::new(next_decl, next_decl))));
        assert_eq!(cst.syntax_count(SyntaxKind::ConstantDeclaration), 2);
        assert!(cst.preserves_source(source));

        let source = "type T = array<string; const next = 1;";
        let cst = CstDocument::build(source, Limits::default());
        let next_decl = source.find("const next").unwrap();
        assert!(cst
            .missing_tokens()
            .contains(&(">".into(), Span::new(next_decl, next_decl))));
        assert_eq!(cst.group_count(GroupKind::TypeArguments), 1);
        assert_eq!(cst.syntax_count(SyntaxKind::ConstantDeclaration), 1);
        assert!(cst.preserves_source(source));

        let source = "const a = 1 } const b = 2;";
        let cst = CstDocument::build(source, Limits::default());
        let errors = cst.error_tokens();
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].raw, "}");
        assert_eq!(cst.syntax_count(SyntaxKind::ConstantDeclaration), 2);
        assert!(cst.preserves_source(source));
    }

    #[test]
    fn malformed_productions_receive_missing_token_markers_at_recovery_points() {
        let cases = [
            ("const x 1;", "=", "x"),
            ("type T string;", "=", "T"),
            ("enum E int32 { A = 1; }", ":", "E"),
            ("struct S", "{", "S"),
            ("default", "identifier", "default"),
            ("struct S { field string; }", ": or =", "field"),
            ("enum E: int32 { A 1; }", "=", "A"),
            ("const x = {a 1};", ":", "a"),
            ("const x = S{a: 1};", "=", "a"),
        ];
        for (source, expected, anchor) in cases {
            let cst = CstDocument::build(source, Limits::default());
            let offset = if anchor == "default" && expected == "identifier" {
                source.len()
            } else {
                source.rfind(anchor).unwrap() + anchor.len()
            };
            assert!(
                cst.missing_tokens()
                    .contains(&(expected.to_string(), Span::new(offset, offset))),
                "missing {expected:?} at {offset} in {source:?}: {:?}",
                cst.missing_tokens()
            );
            assert!(cst.preserves_source(source), "{source:?}");
        }

        let cases = [
            ("const x = ;", "value", '='),
            ("type T = ;", "type", '='),
            ("enum E: { A = 1; }", "underlying type", ':'),
            ("struct S { field: ; }", "type", ':'),
            ("struct S { field = ; }", "value", '='),
            ("enum E: int32 { A = ; }", "value", '='),
            ("const x = {a: };", "value", ':'),
            ("const x = S{a = };", "value", '='),
        ];
        for (source, expected, separator) in cases {
            let cst = CstDocument::build(source, Limits::default());
            let offset = source.rfind(separator).unwrap() + separator.len_utf8();
            assert!(
                cst.missing_tokens()
                    .contains(&(expected.to_string(), Span::new(offset, offset))),
                "missing {expected:?} at {offset} in {source:?}: {:?}",
                cst.missing_tokens()
            );
            assert!(cst.preserves_source(source), "{source:?}");
        }

        for source in ["type T = array<>;", "type T = tuple<string,>;"] {
            let cst = CstDocument::build(source, Limits::default());
            let close = source.find('>').unwrap();
            assert!(cst
                .missing_tokens()
                .contains(&("type expression".into(), Span::new(close, close))));
            assert!(cst.preserves_source(source), "{source:?}");
        }
    }
}
