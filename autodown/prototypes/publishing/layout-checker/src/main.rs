//! PLAN-086: compile ordinary Auto, then extract a bounded layout program
//! from ACE's checked, bound identities. No Auto code is executed here.
use ace_core::{atom_text::Span, hir::*, source::compile_language_source};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{self, Read},
};

// Appended rather than prepended, so source byte ranges remain author ranges.
// Bodies are type-check stubs, never executed. Only these newly bound DefIds
// have layout meaning, not a same-spelled call in a user module.
const CONTRACT: &str = r#"

type LayoutContext {
    width int
    page int
    total int
}
type Content {
    text Str
}
fn layout_at(target Str, width int, f fn(LayoutContext) Content) int { return 0 }
fn layout_footer(f fn(LayoutContext) Content) int { return 0 }
fn measure_height(ctx LayoutContext, content Content) int { return 0 }
fn heading_page(ctx LayoutContext, target Str) int { return 0 }
fn heading_number(ctx LayoutContext, target Str) int { return 0 }
"#;
const SOURCE_MAX: usize = 64 * 1024;
const TEXT_MAX: usize = 4096;
const STEP_MAX: usize = 1536;
const DEPTH_MAX: usize = 40;
const SLOT_MAX: usize = 24;
const SUPPORTED: &str = "layout_program() with constant placements and fn(LayoutContext) Content; immutable scalar captures, typed text, bounded conditions, width, page/total, measure_height and heading queries";

struct Failure {
    span: Span,
    reason: &'static str,
}
type Res<T> = Result<T, Failure>;
fn refuse<T>(span: Span, reason: &'static str) -> Res<T> {
    Err(Failure { span, reason })
}
fn range(file: &str, span: Span, len: usize) -> Value {
    json!({"file":file,"start":span.start.min(len),"end":span.end.min(len)})
}
fn failure(file: &str, code: &str, message: &str, details: Value) -> Value {
    json!({"ok":false,"error":{"code":code,"message":message,"details":details,"file":file}})
}

#[derive(Clone)]
enum Static {
    Scalar(Value),
    Closure {
        def: DefId,
        captures: BTreeMap<LocalId, Value>,
    },
}

struct Program<'a> {
    module: &'a Module,
    file: &'a str,
    len: usize,
    ctx: TypeUse,
    content: TypeUse,
    at: DefId,
    footer: DefId,
    measure: DefId,
    page: DefId,
    number: DefId,
    steps: usize,
    literal_bytes: usize,
    callbacks: Vec<Value>,
    callback_sources: Vec<(DefId, bool, BTreeMap<LocalId, Value>)>,
    placements: Vec<Value>,
    footer_slot: Option<Value>,
}

fn function(
    module: &Module,
    name: &str,
    is_contract: bool,
    len: usize,
) -> Res<(DefId, TypeUse, BodyId)> {
    module
        .defs
        .iter()
        .enumerate()
        .find_map(|(i, def)| match &def.kind {
            DefKind::Function {
                name: actual,
                ty,
                body,
                ..
            } if actual.strip_prefix("sf_") == Some(name)
                && (def.span.start >= len) == is_contract =>
            {
                Some((DefId(i as u32), TypeUse::Ref(*ty), *body))
            }
            _ => None,
        })
        .ok_or(Failure {
            span: Span { start: 0, end: 0 },
            reason: "missing ordinary Auto layout_program() or unresolved layout contract",
        })
}

impl<'a> Program<'a> {
    fn compile(module: &'a Module, file: &'a str, len: usize) -> Res<Value> {
        let (at, at_ty, _) = function(module, "layout_at", true, len)?;
        let footer = function(module, "layout_footer", true, len)?.0;
        let measure = function(module, "measure_height", true, len)?.0;
        let page = function(module, "heading_page", true, len)?.0;
        let number = function(module, "heading_number", true, len)?.0;
        let (_, entry_ty, entry) = function(module, "layout_program", false, len)?;
        let TypeUse::Ref(at_ty) = at_ty else {
            unreachable!("owned contract")
        };
        let TypeKind::Function(at_sig) = &module.types[at_ty.0 as usize].kind else {
            unreachable!("owned contract")
        };
        let TypeUse::Ref(callback_ty) = at_sig.params[2] else {
            unreachable!("owned contract")
        };
        let TypeKind::Closure(cb_sig) = &module.types[callback_ty.0 as usize].kind else {
            unreachable!("owned contract")
        };
        let mut p = Self {
            module,
            file,
            len,
            ctx: cb_sig.params[0],
            content: cb_sig.result,
            at,
            footer,
            measure,
            page,
            number,
            steps: 0,
            literal_bytes: 0,
            callbacks: vec![],
            callback_sources: vec![],
            placements: vec![],
            footer_slot: None,
        };
        let body = &module.bodies[entry.0 as usize];
        let entry_sig = p.signature(entry_ty);
        if !entry_sig.is_some_and(|sig| sig.params.is_empty() && p.int(sig.result)) {
            return refuse(
                body.span,
                "layout_program must take no parameters and return int",
            );
        }
        let mut frozen = BTreeMap::new();
        let block = &body.blocks[body.entry.0 as usize];
        for stmt in &block.stmts {
            p.charge(0, block.span)?;
            match stmt {
                Stmt::Let { local, value } => {
                    let local_def = &body.locals[local.0 as usize];
                    if local_def.mutable {
                        return refuse(local_def.span, "mutable placement local or capture");
                    }
                    let s = match p.registration(body, *value, &frozen)? {
                        Some(registered) => registered,
                        None => p.static_value(body, *value, &frozen, 0)?,
                    };
                    frozen.insert(*local, s);
                }
                Stmt::Return { value } => {
                    if p.registration(body, *value, &frozen)?.is_none()
                        && !matches!(p.static_value(body, *value, &frozen, 0)?, Static::Scalar(v) if v == json!(0))
                    {
                        return refuse(
                            body.exprs[value.0 as usize].span,
                            "return a registration or 0 from layout_program",
                        );
                    }
                    break;
                }
                _ => {
                    return refuse(
                        stmt_span(body, stmt, block.span),
                        "layout_program permits only immutable bindings and registrations in document-independent order",
                    );
                }
            }
        }
        if p.callbacks.is_empty() {
            return refuse(body.span, "layout_program contains no placements");
        }
        Ok(
            json!({"version":1,"callbacks":p.callbacks,"placements":p.placements,"footer":p.footer_slot}),
        )
    }

    fn kind(&self, ty: TypeUse) -> Option<&TypeKind> {
        if let TypeUse::Ref(id) = ty {
            Some(&self.module.types[id.0 as usize].kind)
        } else {
            None
        }
    }
    fn int(&self, ty: TypeUse) -> bool {
        ty == TypeUse::Builtin(BuiltinType::I32) || matches!(self.kind(ty), Some(TypeKind::I32))
    }
    fn boolean(&self, ty: TypeUse) -> bool {
        ty == TypeUse::Builtin(BuiltinType::Bool) || matches!(self.kind(ty), Some(TypeKind::Bool))
    }
    fn owned_text(&self, ty: TypeUse) -> bool {
        matches!(ty, TypeUse::Builtin(BuiltinType::StrOwned))
            || matches!(self.kind(ty), Some(TypeKind::StrOwned))
    }
    fn text(&self, ty: TypeUse) -> bool {
        self.owned_text(ty) || matches!(self.kind(ty), Some(TypeKind::Str))
    }
    fn signature(&self, ty: TypeUse) -> Option<&FnSig> {
        match self.kind(ty) {
            Some(TypeKind::Function(sig) | TypeKind::Closure(sig)) => Some(sig),
            _ => None,
        }
    }
    fn charge(&mut self, depth: usize, span: Span) -> Res<()> {
        self.steps += 1;
        if depth > DEPTH_MAX || self.steps > STEP_MAX {
            refuse(span, "layout expression/statement budget exceeded")
        } else {
            Ok(())
        }
    }
    fn literal(&self, expr: &Expr) -> Res<Option<Value>> {
        Ok(match &expr.kind {
            ExprKind::Constant { value } if self.boolean(expr.ty) => Some(json!(value != &0)),
            ExprKind::Constant { value } if self.int(expr.ty) => Some(json!(value)),
            ExprKind::StrLit { value } if value.len() <= TEXT_MAX => Some(json!(value)),
            ExprKind::StrLit { .. } => {
                return refuse(expr.span, "layout text literal exceeds byte budget");
            }
            _ => None,
        })
    }
    fn static_value(
        &mut self,
        body: &Body,
        id: ExprId,
        env: &BTreeMap<LocalId, Static>,
        depth: usize,
    ) -> Res<Static> {
        let expr = &body.exprs[id.0 as usize];
        self.charge(depth, expr.span)?;
        if let Some(value) = self.literal(expr)? {
            return Ok(Static::Scalar(value));
        }
        match &expr.kind {
            ExprKind::ReadLocal { local } if !body.locals[local.0 as usize].mutable => {
                env.get(local).cloned().ok_or(Failure {
                    span: expr.span,
                    reason: "value is not frozen before layout",
                })
            }
            ExprKind::TextToOwned { operand } => self.static_value(body, *operand, env, depth + 1),
            ExprKind::CreateClosure { callee, captures } => {
                let DefKind::Function { body: cb, .. } = self.module.defs[callee.0 as usize].kind
                else {
                    return refuse(expr.span, "callback must be a checked local function value");
                };
                let cb = &self.module.bodies[cb.0 as usize];
                let mut leaves: Vec<_> = cb
                    .locals
                    .iter()
                    .enumerate()
                    .filter(|(_, l)| l.role == LocalRole::Capture)
                    .collect();
                leaves.sort_by_key(|(_, l)| l.index);
                if leaves.len() != captures.len() {
                    return refuse(expr.span, "unresolved callback environment");
                }
                let mut frozen = BTreeMap::new();
                let mut bytes = 0;
                for (index, ((id, dest), capture)) in leaves.into_iter().zip(captures).enumerate() {
                    let source = &body.locals[capture.local.0 as usize];
                    let passive = |l: &LocalDef| {
                        self.int(l.ty) || self.boolean(l.ty) || self.owned_text(l.ty)
                    };
                    if dest.index != Some(index as u32)
                        || capture.mode != CaptureMode::Move
                        || source.mutable
                        || dest.mutable
                        || !passive(source)
                        || !passive(dest)
                    {
                        return refuse(
                            source.span,
                            "callback capture must be an immutable owned scalar value",
                        );
                    }
                    let Some(Static::Scalar(value)) = env.get(&capture.local) else {
                        return refuse(source.span, "callback capture has no frozen initializer");
                    };
                    bytes += value.as_str().map_or(8, str::len);
                    if bytes > TEXT_MAX {
                        return refuse(source.span, "callback capture byte budget exceeded");
                    }
                    frozen.insert(LocalId(id as u32), value.clone());
                }
                Ok(Static::Closure {
                    def: *callee,
                    captures: frozen,
                })
            }
            _ => refuse(
                expr.span,
                "registration requires frozen literals and a checked function value; runtime calls and globals are not allowed",
            ),
        }
    }

    fn registration(
        &mut self,
        body: &Body,
        id: ExprId,
        env: &BTreeMap<LocalId, Static>,
    ) -> Res<Option<Static>> {
        let expr = &body.exprs[id.0 as usize];
        let ExprKind::Call {
            callee,
            eval_args,
            bindings,
        } = &expr.kind
        else {
            return Ok(None);
        };
        let is_footer = *callee == self.footer;
        if !is_footer && *callee != self.at {
            return Ok(None);
        }
        if self.placements.len() + usize::from(self.footer_slot.is_some()) >= SLOT_MAX
            || (is_footer && self.footer_slot.is_some())
        {
            return refuse(
                expr.span,
                "too many layout placements or more than one footer",
            );
        }
        let params = args(
            eval_args,
            bindings,
            if is_footer { 1 } else { 3 },
            expr.span,
        )?;
        let closure = self.static_value(body, params[if is_footer { 0 } else { 2 }], env, 0)?;
        let Static::Closure { def, captures } = closure else {
            return refuse(expr.span, "expected a checked callback function value");
        };
        let DefKind::Function { ty, body: cb, .. } = self.module.defs[def.0 as usize].kind else {
            unreachable!("checked closure")
        };
        if !self
            .signature(TypeUse::Ref(ty))
            .is_some_and(|sig| sig.params == [self.ctx] && sig.result == self.content)
        {
            return refuse(expr.span, "callback must be fn(LayoutContext) Content");
        }
        let callback = if let Some(existing) = self
            .callback_sources
            .iter()
            .position(|(d, f, values)| *d == def && *f == is_footer && *values == captures)
        {
            existing
        } else {
            let callback = self.callbacks.len();
            let cb = &self.module.bodies[cb.0 as usize];
            let ctx = cb
                .locals
                .iter()
                .position(|l| {
                    l.role == LocalRole::Param
                        && l.index == Some(0)
                        && !l.mutable
                        && l.ty == self.ctx
                })
                .map(|i| LocalId(i as u32))
                .ok_or(Failure {
                    span: cb.span,
                    reason: "expected a read-only layout context parameter",
                })?;
            let scope = Callback {
                program: self,
                body: cb,
                ctx,
                captures: captures.clone(),
                footer: is_footer,
            };
            let block = &cb.blocks[cb.entry.0 as usize];
            let layout = scope.lower(vec![(&block.stmts, block.span)], BTreeSet::new(), 0)?;
            text_budget(
                &layout,
                &mut BTreeMap::new(),
                &mut self.literal_bytes,
                cb.span,
            )?;
            self.callback_sources.push((def, is_footer, captures));
            self.callbacks.push(layout);
            callback
        };
        let site = range(self.file, expr.span, self.len);
        if is_footer {
            self.footer_slot = Some(json!({"callback":callback,"range":site}));
        } else {
            let target = self.static_value(body, params[0], env, 0)?;
            let width = self.static_value(body, params[1], env, 0)?;
            let (Static::Scalar(Value::String(target)), Static::Scalar(width)) = (target, width)
            else {
                return refuse(
                    expr.span,
                    "placement target and width must be frozen string and integer values",
                );
            };
            if target.is_empty()
                || target.len() > 256
                || !width.as_i64().is_some_and(|w| (1..=1000).contains(&w))
            {
                return refuse(
                    expr.span,
                    "placement requires a target ID and a width of 1..1000 pt",
                );
            }
            self.placements
                .push(json!({"target":target,"width":width,"callback":callback,"range":site}));
        }
        Ok(Some(Static::Scalar(json!(0))))
    }
}

fn args(values: &[ExprId], bindings: &[CallBinding], n: usize, span: Span) -> Res<Vec<ExprId>> {
    if values.len() != n || bindings.len() != n || bindings.iter().any(|b| b.moved) {
        return refuse(
            span,
            "layout requires non-consuming arguments of the checked signature",
        );
    }
    (0..n)
        .map(|i| {
            bindings
                .iter()
                .find(|b| b.param as usize == i)
                .and_then(|b| values.get(b.arg as usize))
                .copied()
                .ok_or(Failure {
                    span,
                    reason: "layout argument binding is unresolved",
                })
        })
        .collect()
}
fn stmt_span(body: &Body, stmt: &Stmt, default: Span) -> Span {
    match stmt {
        Stmt::Let { local, .. } => body.locals[local.0 as usize].span,
        Stmt::Assign { place, .. } => body.places[place.0 as usize].span,
        Stmt::Loop { body: id, .. } => body.blocks[id.0 as usize].span,
        Stmt::Eval { value } | Stmt::Fail { value } | Stmt::Return { value } => {
            body.exprs[value.0 as usize].span
        }
        _ => default,
    }
}

// Each expression has a conservative UTF-8 result size. Account for result
// reuse through locals rather than just counting text literals in the source.
// This walks trusted output of Callback (not arbitrary deserialized JSON).
fn text_budget(
    layout: &Value,
    scope: &mut BTreeMap<u64, usize>,
    literals: &mut usize,
    span: Span,
) -> Res<usize> {
    let node = layout.as_array().expect("lowered layout expression");
    let bytes = match node[0].as_str().expect("expression tag") {
        "str" => {
            let len = node[1].as_str().expect("checked text").len();
            *literals += len;
            if *literals > TEXT_MAX * 8 {
                return refuse(span, "layout literal byte budget exceeded");
            }
            len
        }
        "int" | "bool" | "heading_page" | "heading_number" | "width" | "page" | "total" => 0,
        "local" => scope[&node[1].as_u64().expect("local ID")],
        "let" => {
            let id = node[1].as_u64().expect("local ID");
            let value = text_budget(&node[2], scope, literals, span)?;
            let old = scope.insert(id, value);
            let size = text_budget(&node[3], scope, literals, span)?;
            if let Some(previous) = old {
                scope.insert(id, previous);
            } else {
                scope.remove(&id);
            }
            size
        }
        "if" => {
            text_budget(&node[1], scope, literals, span)?;
            text_budget(&node[2], scope, literals, span)?
                .max(text_budget(&node[3], scope, literals, span)?)
        }
        "concat" => {
            text_budget(&node[1], scope, literals, span)?
                + text_budget(&node[2], scope, literals, span)?
        }
        "content" => text_budget(&node[1], scope, literals, span)?,
        "display" => {
            text_budget(&node[1], scope, literals, span)?;
            11
        }
        "not" | "measure" => {
            text_budget(&node[1], scope, literals, span)?;
            0
        }
        op @ ("binary" | "and" | "or") => {
            for child in &node[if op == "binary" { 2 } else { 1 }..] {
                text_budget(child, scope, literals, span)?;
            }
            0
        }
        _ => unreachable!("expression emitted by Callback"),
    };
    if bytes > TEXT_MAX {
        return refuse(span, "layout text expansion budget exceeded");
    }
    Ok(bytes)
}

struct Callback<'b, 'a> {
    program: &'b mut Program<'a>,
    body: &'a Body,
    ctx: LocalId,
    captures: BTreeMap<LocalId, Value>,
    footer: bool,
}
fn scalar(value: &Value) -> Value {
    json!([
        if value.is_i64() {
            "int"
        } else if value.is_boolean() {
            "bool"
        } else {
            "str"
        },
        value
    ])
}
impl<'b, 'a> Callback<'b, 'a> {
    // Pending fall-through blocks are lowered at each branch, not copied as
    // uncharged IR. Return terminates its own branch exactly as in Auto.
    fn lower(
        mut self,
        pending: Vec<(&'a [Stmt], Span)>,
        scope: BTreeSet<LocalId>,
        depth: usize,
    ) -> Res<Value> {
        self.sequence(pending, scope, depth)
    }
    fn sequence(
        &mut self,
        mut pending: Vec<(&'a [Stmt], Span)>,
        mut scope: BTreeSet<LocalId>,
        depth: usize,
    ) -> Res<Value> {
        while let Some((stmts, span)) = pending.pop() {
            let Some((stmt, rest)) = stmts.split_first() else {
                continue;
            };
            self.program
                .charge(depth, stmt_span(self.body, stmt, span))?;
            if !rest.is_empty() {
                pending.push((rest, span));
            }
            return match stmt {
                Stmt::Let { local, value } => {
                    let l = &self.body.locals[local.0 as usize];
                    if l.mutable {
                        return refuse(l.span, "mutable local in layout callback");
                    }
                    let result = self.expr(*value, &scope, depth + 1)?;
                    scope.insert(*local);
                    Ok(json!([
                        "let",
                        local.0,
                        result,
                        self.sequence(pending, scope, depth + 1)?
                    ]))
                }
                Stmt::Return { value } => self.expr(*value, &scope, depth + 1),
                Stmt::If { cond, then, els } => {
                    let cond = self.expr(*cond, &scope, depth + 1)?;
                    let block = &self.body.blocks[then.0 as usize];
                    let mut yes = pending.clone();
                    yes.push((&block.stmts, block.span));
                    if let Some(els) = els {
                        let block = &self.body.blocks[els.0 as usize];
                        pending.push((&block.stmts, block.span));
                    }
                    Ok(json!([
                        "if",
                        cond,
                        self.sequence(yes, scope.clone(), depth + 1)?,
                        self.sequence(pending, scope, depth + 1)?
                    ]))
                }
                _ => refuse(
                    stmt_span(self.body, stmt, span),
                    "mutation, loops, failure and effect statements are not available during layout",
                ),
            };
        }
        refuse(self.body.span, "callback must return Content on every path")
    }
    fn is_context(&self, id: ExprId) -> bool {
        matches!(self.body.exprs[id.0 as usize].kind, ExprKind::ReadLocal { local } if local == self.ctx)
    }
    fn expr(&mut self, id: ExprId, scope: &BTreeSet<LocalId>, depth: usize) -> Res<Value> {
        let expr = &self.body.exprs[id.0 as usize];
        self.program.charge(depth, expr.span)?;
        if let Some(literal) = self.program.literal(expr)? {
            return Ok(scalar(&literal));
        }
        let here = expr.span;
        if !(self.program.int(expr.ty)
            || self.program.boolean(expr.ty)
            || self.program.text(expr.ty)
            || expr.ty == self.program.content)
        {
            return refuse(
                here,
                "layout supports only int, bool, text and plain Content values",
            );
        }
        match &expr.kind {
            ExprKind::ReadLocal { local } if scope.contains(local) => Ok(json!(["local", local.0])),
            ExprKind::ReadLocal { local } if self.captures.contains_key(local) => {
                Ok(scalar(&self.captures[local]))
            }
            ExprKind::FieldGet { base, path } if self.is_context(*base) && path.len() == 1 => {
                Ok(match (path[0].0, self.footer) {
                    (0, false) => json!(["width"]),
                    (1, _) => json!(["page"]),
                    (2, _) => json!(["total"]),
                    _ => return refuse(here, "width is available only in body layout slots"),
                })
            }
            ExprKind::RecordCtor {
                eval_args,
                bindings,
                ..
            } if eval_args.len() == 1
                && bindings.len() == 1
                && bindings[0].field == 0
                && expr.ty == self.program.content =>
            {
                Ok(json!([
                    "content",
                    self.expr(eval_args[bindings[0].arg as usize], scope, depth + 1)?
                ]))
            }
            ExprKind::TextDisplay { operand }
                if self.program.int(self.body.exprs[operand.0 as usize].ty) =>
            {
                Ok(json!(["display", self.expr(*operand, scope, depth + 1)?]))
            }
            ExprKind::TextConcat { lhs, rhs } => Ok(json!([
                "concat",
                self.expr(*lhs, scope, depth + 1)?,
                self.expr(*rhs, scope, depth + 1)?
            ])),
            ExprKind::TextToOwned { operand }
            | ExprKind::TextToBorrowed { operand }
            | ExprKind::TextClone { operand } => self.expr(*operand, scope, depth + 1),
            ExprKind::Unary {
                op: UnaryOp::NotBool,
                operand,
            } => Ok(json!(["not", self.expr(*operand, scope, depth + 1)?])),
            ExprKind::Unary {
                op: UnaryOp::NegI32,
                operand,
            } => Ok(json!([
                "binary",
                "sub_i32",
                ["int", 0],
                self.expr(*operand, scope, depth + 1)?
            ])),
            ExprKind::Logical { op, lhs, rhs } => Ok(json!([
                match op {
                    LogicOp::And => "and",
                    LogicOp::Or => "or",
                },
                self.expr(*lhs, scope, depth + 1)?,
                self.expr(*rhs, scope, depth + 1)?
            ])),
            ExprKind::Binary { op, lhs, rhs, .. } => {
                if !matches!(
                    op,
                    BinOp::AddI32
                        | BinOp::SubI32
                        | BinOp::MulI32
                        | BinOp::LtI32
                        | BinOp::LeI32
                        | BinOp::GtI32
                        | BinOp::GeI32
                        | BinOp::Eq
                        | BinOp::Ne
                ) || !(self.program.int(self.body.exprs[lhs.0 as usize].ty)
                    || self.program.boolean(self.body.exprs[lhs.0 as usize].ty))
                {
                    return refuse(here, "unsupported operator or operand type during layout");
                }
                Ok(json!([
                    "binary",
                    op.as_str(),
                    self.expr(*lhs, scope, depth + 1)?,
                    self.expr(*rhs, scope, depth + 1)?
                ]))
            }
            ExprKind::Call {
                callee,
                eval_args,
                bindings,
            } if [self.program.measure, self.program.page, self.program.number]
                .contains(callee) =>
            {
                let params = args(eval_args, bindings, 2, here)?;
                let unview = |id: ExprId| match self.body.exprs[id.0 as usize].kind {
                    ExprKind::BorrowView { base } => base,
                    _ => id,
                };
                if !self.is_context(unview(params[0])) {
                    return refuse(
                        here,
                        "layout observation must use the current callback context",
                    );
                }
                if *callee == self.program.measure {
                    if self.footer {
                        return refuse(here, "measurement is available only in body layout slots");
                    }
                    return Ok(json!([
                        "measure",
                        self.expr(unview(params[1]), scope, depth + 1)?
                    ]));
                }
                let target = &self.body.exprs[params[1].0 as usize];
                let target = match &target.kind {
                    ExprKind::StrLit { value } => Some(value.as_str()),
                    ExprKind::ReadLocal { local } => {
                        self.captures.get(local).and_then(Value::as_str)
                    }
                    _ => None,
                };
                match target {
                    Some(target) if !target.is_empty() && target.len() <= 256 => Ok(json!([
                        if *callee == self.program.page {
                            "heading_page"
                        } else {
                            "heading_number"
                        },
                        target
                    ])),
                    _ => refuse(
                        here,
                        "heading queries require one literal or frozen capture target ID",
                    ),
                }
            }
            ExprKind::Call { .. } | ExprKind::CallClosure { .. } => refuse(
                here,
                "ordinary calls, global reads, IO and opaque functions are not available during layout",
            ),
            _ => refuse(
                here,
                "checked expression is outside the supported layout subset",
            ),
        }
    }
}

fn run(file: &str, source: &str) -> Value {
    let len = source.len();
    if len == 0 || len > SOURCE_MAX {
        return failure(
            file,
            "E_LAYOUT_CALLBACK_UNSUPPORTED",
            "layout source exceeds byte budget or is empty",
            json!({"range":range(file, Span { start: 0, end: len }, len),"reason":"source byte budget","supported":SUPPORTED}),
        );
    }
    let compiled = match compile_language_source(&(source.to_owned() + CONTRACT), file, &[]) {
        Ok(compiled) => compiled,
        Err(ds) => {
            return failure(
                file,
                "E_LAYOUT_CHECK",
                "Auto rejected layout source",
                json!({"diagnostics": ds.iter().take(16).map(|d| json!({"stage":d.stage.as_str(),"code":d.code,"message":d.message,"range":range(file,d.span,len)})).collect::<Vec<_>>() }),
            );
        }
    };
    let modules = &compiled.checked.bundle().modules;
    let result = match modules.as_slice() {
        [module] => Program::compile(module, file, len),
        _ => refuse(
            Span { start: 0, end: len },
            "only one source module is supported",
        ),
    };
    match result {
        Ok(ir) => json!({"ok":true,"layout":ir}),
        Err(err) => failure(
            file,
            "E_LAYOUT_CALLBACK_UNSUPPORTED",
            err.reason,
            json!({"range":range(file, err.span, len), "reason":err.reason, "supported":SUPPORTED}),
        ),
    }
}

fn main() {
    let file = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "layout.at".into());
    let mut source = String::new();
    let result = if io::stdin()
        .take((SOURCE_MAX + 4) as u64)
        .read_to_string(&mut source)
        .is_ok()
    {
        run(&file, &source)
    } else {
        failure(
            &file,
            "E_LAYOUT_CHECK",
            "expected UTF-8 Auto layout source",
            json!({}),
        )
    };
    println!("{result}");
}
