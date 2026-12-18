import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const LEVEL_RANK = { none: 0, patch: 1, minor: 2, major: 3 };

function maxLevel(a, b) {
    return (LEVEL_RANK[a] || 0) >= (LEVEL_RANK[b] || 0) ? a : b;
}

function mergeResult(target, result) {
    target.level = maxLevel(target.level, result.level);
    if (result.details) target.details.push(...result.details);
    return target;
}

function git(root, args) {
    return execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

function normalizeSignature(text) {
    return String(text || '')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n\r]*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function isSourceFile(filePath) {
    return /\.(?:[cm]?[jt]sx?|rs|h)$/i.test(String(filePath || ''));
}

function isApiSourceFile(filePath, scope) {
    if (!filePath || !isSourceFile(filePath)) return false;
    const relativePath = scope && filePath.startsWith(`${scope}/`) ? filePath.slice(scope.length + 1) : filePath;
    if (/(^|\/)(?:tests?|__tests__|scripts)\//.test(relativePath)) return false;
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(relativePath)) return false;
    return true;
}

function loadTypeScript(root) {
    for (const base of [join(root, 'package.json'), import.meta.url]) {
        try {
            const requireFrom = createRequire(base);
            const ts = requireFrom('typescript');
            if (ts && typeof ts.createSourceFile === 'function') return ts;
        } catch {
        }
    }
    return null;
}

function scriptKindFor(ts, fileName) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
    if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
    if (/\.(?:js|mjs|cjs)$/.test(lower)) return ts.ScriptKind.JS;
    return ts.ScriptKind.TS;
}

function addEntry(entries, name, descriptor) {
    if (!name) return;
    const existing = entries.get(name);
    if (!existing) {
        entries.set(name, descriptor);
        return;
    }
    if (existing.kind === 'function' && descriptor.kind === 'function') {
        existing.overloads.push(...descriptor.overloads);
        return;
    }
    if (existing.kind === 'interface' && descriptor.kind === 'interface') {
        for (const [key, list] of descriptor.members.entries()) {
            const target = existing.members.get(key) || [];
            target.push(...list);
            existing.members.set(key, target);
        }
        if (descriptor.heritage) existing.heritage = [existing.heritage, descriptor.heritage].filter(Boolean).join(' ');
        return;
    }
    entries.set(name, descriptor);
}

function addMember(members, key, descriptor) {
    const list = members.get(key) || [];
    list.push(descriptor);
    members.set(key, list);
}

function splitTopLevel(text) {
    const parts = [];
    let depth = 0;
    let current = '';
    for (const ch of text) {
        if (ch === '<' || ch === '(' || ch === '[' || ch === '{') depth += 1;
        if (ch === '>' || ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
        if (ch === ',' && depth === 0) {
            parts.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
}

function compareTypeParams(oldParams, newParams) {
    if (JSON.stringify(oldParams) === JSON.stringify(newParams)) return { level: 'none', details: [] };
    if (oldParams.length === 0) {
        return {
            level: newParams.every((param) => param.includes('=')) ? 'minor' : 'major',
            details: ['added type parameters'],
        };
    }
    if (newParams.length < oldParams.length) {
        return { level: 'major', details: ['removed type parameters'] };
    }
    for (let i = 0; i < oldParams.length; i += 1) {
        if (oldParams[i] !== newParams[i]) return { level: 'major', details: ['changed type parameters'] };
    }
    if (newParams.length > oldParams.length) {
        const extra = newParams.slice(oldParams.length);
        return {
            level: extra.every((param) => param.includes('=')) ? 'minor' : 'major',
            details: ['added type parameters'],
        };
    }
    return { level: 'none', details: [] };
}

function compareFunctionSignature(oldSig, newSig) {
    const result = { level: 'none', details: [] };
    mergeResult(result, compareTypeParams(oldSig.typeParams, newSig.typeParams));
    if (oldSig.async !== newSig.async) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed async modifier');
    }
    if (oldSig.generator !== newSig.generator) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed generator modifier');
    }
    const oldParams = oldSig.params;
    const newParams = newSig.params;
    const common = Math.min(oldParams.length, newParams.length);
    for (let i = 0; i < common; i += 1) {
        const oldParam = oldParams[i];
        const newParam = newParams[i];
        if (oldParam.rest !== newParam.rest) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed rest parameter');
        }
        if (oldParam.type !== newParam.type) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed parameter type');
        }
        if (oldParam.optional && !newParam.optional) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('parameter became required');
        } else if (!oldParam.optional && newParam.optional) {
            result.level = maxLevel(result.level, 'minor');
            result.details.push('parameter became optional');
        }
    }
    if (newParams.length > oldParams.length) {
        for (let i = oldParams.length; i < newParams.length; i += 1) {
            if (newParams[i].optional || newParams[i].rest) {
                result.level = maxLevel(result.level, 'minor');
                result.details.push('added optional parameter');
            } else {
                result.level = maxLevel(result.level, 'major');
                result.details.push('added required parameter');
            }
        }
    } else if (newParams.length < oldParams.length) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('removed parameter');
    }
    if (oldSig.returnType !== newSig.returnType) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed return type');
    }
    return result;
}

function signatureKey(sig) {
    return JSON.stringify({
        async: sig.async,
        generator: sig.generator,
        typeParams: sig.typeParams,
        params: sig.params,
        returnType: sig.returnType,
    });
}

function compareFunctionOverloads(oldOverloads, newOverloads) {
    if (oldOverloads.length === 1 && newOverloads.length === 1) {
        return compareFunctionSignature(oldOverloads[0], newOverloads[0]);
    }
    const result = { level: 'none', details: [] };
    const used = new Set();
    const remainingOld = [];
    for (const oldSig of oldOverloads) {
        const key = signatureKey(oldSig);
        const exactIndex = newOverloads.findIndex((sig, index) => !used.has(index) && signatureKey(sig) === key);
        if (exactIndex >= 0) used.add(exactIndex);
        else remainingOld.push(oldSig);
    }
    for (const oldSig of remainingOld) {
        let best = null;
        for (let index = 0; index < newOverloads.length; index += 1) {
            if (used.has(index)) continue;
            const compared = compareFunctionSignature(oldSig, newOverloads[index]);
            if (compared.level !== 'major') {
                best = { index, compared };
                break;
            }
        }
        if (best) {
            used.add(best.index);
            mergeResult(result, best.compared);
        } else {
            result.level = maxLevel(result.level, 'major');
            result.details.push('removed or changed function overload');
        }
    }
    for (let index = 0; index < newOverloads.length; index += 1) {
        if (used.has(index)) continue;
        result.level = maxLevel(result.level, 'minor');
        result.details.push('added function overload');
    }
    return result;
}

function createTypeScriptExtractor(ts, fileName, text) {
    const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKindFor(ts, fileName));
    const textOf = (node) => normalizeSignature(node.getText(sourceFile));
    const modifiersOf = (node) => (ts.canHaveModifiers(node) ? ts.getModifiers(node) || [] : []);
    const hasModifier = (node, kind) => modifiersOf(node).some((mod) => mod.kind === kind);
    const typeParamsOf = (node) => (node.typeParameters || []).map((param) => textOf(param));
    const paramsOf = (params) => (params || []).map((param) => ({
        rest: Boolean(param.dotDotDotToken),
        optional: Boolean(param.questionToken || param.initializer),
        type: param.type ? textOf(param.type) : '',
    }));
    const functionLike = (node) => ({
        async: hasModifier(node, ts.SyntaxKind.AsyncKeyword),
        generator: Boolean(node.asteriskToken),
        typeParams: typeParamsOf(node),
        params: paramsOf(node.parameters),
        returnType: node.type ? textOf(node.type) : '',
    });
    const memberName = (name) => {
        if (!name) return '';
        if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
        return textOf(name);
    };
    const isPrivateMember = (member) => {
        const mods = modifiersOf(member);
        return mods.some((mod) => mod.kind === ts.SyntaxKind.PrivateKeyword)
            || Boolean(member.name && ts.isPrivateIdentifier(member.name));
    };
    const accessOf = (member) => {
        const mods = modifiersOf(member);
        if (mods.some((mod) => mod.kind === ts.SyntaxKind.ProtectedKeyword)) return 'protected';
        return 'public';
    };
    const buildClassMembers = (classNode) => {
        const members = new Map();
        for (const member of classNode.members || []) {
            if (ts.isSemicolonClassElement(member) || ts.isClassStaticBlockDeclaration(member)) continue;
            if (isPrivateMember(member)) continue;
            const access = accessOf(member);
            const mods = modifiersOf(member);
            const isStatic = mods.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword);
            const isAbstract = mods.some((mod) => mod.kind === ts.SyntaxKind.AbstractKeyword);
            const prefix = isStatic ? 'static:' : '';
            if (ts.isConstructorDeclaration(member)) {
                addMember(members, 'constructor', {
                    kind: 'constructor',
                    access,
                    signature: functionLike(member),
                });
                continue;
            }
            const name = memberName(member.name);
            if (ts.isPropertyDeclaration(member)) {
                addMember(members, `${prefix}property:${name}`, {
                    kind: 'property',
                    access,
                    static: isStatic,
                    readonly: mods.some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword),
                    optional: Boolean(member.questionToken),
                    abstract: isAbstract,
                    type: member.type ? textOf(member.type) : '',
                });
            } else if (ts.isMethodDeclaration(member)) {
                addMember(members, `${prefix}method:${name}`, {
                    kind: 'method',
                    access,
                    static: isStatic,
                    optional: Boolean(member.questionToken),
                    abstract: isAbstract,
                    signature: functionLike(member),
                });
            } else if (ts.isGetAccessorDeclaration(member)) {
                addMember(members, `${prefix}get:${name}`, {
                    kind: 'get',
                    access,
                    static: isStatic,
                    signature: functionLike(member),
                });
            } else if (ts.isSetAccessorDeclaration(member)) {
                addMember(members, `${prefix}set:${name}`, {
                    kind: 'set',
                    access,
                    static: isStatic,
                    signature: functionLike(member),
                });
            } else if (ts.isIndexSignatureDeclaration(member)) {
                const memberText = textOf(member);
                addMember(members, `${prefix}index:${memberText}`, {
                    kind: 'index',
                    access,
                    static: isStatic,
                    text: memberText,
                });
            }
        }
        return members;
    };
    const buildTypeMembers = (elements) => {
        const members = new Map();
        const prefix = '';
        for (const member of elements || []) {
            if (ts.isPropertySignature(member)) {
                addMember(members, `${prefix}property:${memberName(member.name)}`, {
                    kind: 'property',
                    optional: Boolean(member.questionToken),
                    readonly: modifiersOf(member).some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword),
                    type: member.type ? textOf(member.type) : '',
                });
            } else if (ts.isMethodSignature(member)) {
                addMember(members, `${prefix}method:${memberName(member.name)}`, {
                    kind: 'method',
                    optional: Boolean(member.questionToken),
                    signature: functionLike(member),
                });
            } else if (ts.isCallSignatureDeclaration(member)) {
                addMember(members, `${prefix}call`, { kind: 'call', signature: functionLike(member) });
            } else if (ts.isConstructSignatureDeclaration(member)) {
                addMember(members, `${prefix}construct`, { kind: 'construct', signature: functionLike(member) });
            } else if (ts.isIndexSignatureDeclaration(member)) {
                const memberText = textOf(member);
                addMember(members, `${prefix}index:${memberText}`, { kind: 'index', text: memberText });
            }
        }
        return members;
    };
    const classDescriptor = (node, name) => ({
        name,
        abstract: hasModifier(node, ts.SyntaxKind.AbstractKeyword),
        typeParams: typeParamsOf(node),
        heritage: (node.heritageClauses || []).map((clause) => textOf(clause)).join(' '),
        members: buildClassMembers(node),
    });
    const interfaceDescriptor = (node) => ({
        kind: 'interface',
        name: node.name.text,
        typeParams: typeParamsOf(node),
        heritage: (node.heritageClauses || []).map((clause) => textOf(clause)).join(' '),
        members: buildTypeMembers(node.members),
    });
    const typeDescriptor = (node) => {
        const typeNode = node.type;
        const base = { kind: 'type', name: node.name.text, typeParams: typeParamsOf(node) };
        if (ts.isTypeLiteralNode(typeNode)) {
            return { ...base, typeKind: 'literal', members: buildTypeMembers(typeNode.members) };
        }
        if (ts.isUnionTypeNode(typeNode)) {
            return { ...base, typeKind: 'union', members: typeNode.types.map((item) => textOf(item)).sort() };
        }
        return { ...base, typeKind: 'other', text: textOf(typeNode) };
    };
    const enumDescriptor = (node) => {
        const members = new Map();
        for (const member of node.members || []) {
            members.set(memberName(member.name), member.initializer ? textOf(member.initializer) : '');
        }
        return {
            kind: 'enum',
            name: node.name.text,
            isConst: hasModifier(node, ts.SyntaxKind.ConstKeyword),
            members,
        };
    };
    const describeObjectLiteral = (node) => {
        const properties = new Map();
        let spreadIndex = 0;
        for (const prop of node.properties || []) {
            if (ts.isPropertyAssignment(prop)) {
                const key = memberName(prop.name);
                if (key) properties.set(key, describeExpression(prop.initializer));
            } else if (ts.isShorthandPropertyAssignment(prop)) {
                properties.set(prop.name.text, { kind: 'unknown' });
            } else if (ts.isMethodDeclaration(prop)) {
                const key = memberName(prop.name);
                if (key) properties.set(key, { kind: 'function', signature: functionLike(prop) });
            } else if (ts.isGetAccessorDeclaration(prop)) {
                const key = memberName(prop.name);
                if (key) properties.set(`get:${key}`, { kind: 'function', signature: functionLike(prop) });
            } else if (ts.isSetAccessorDeclaration(prop)) {
                const key = memberName(prop.name);
                if (key) properties.set(`set:${key}`, { kind: 'function', signature: functionLike(prop) });
            } else if (ts.isSpreadAssignment(prop)) {
                properties.set(`spread:${spreadIndex}`, { kind: 'unknown' });
                spreadIndex += 1;
            }
        }
        return { kind: 'object', properties };
    };
    const describeArrayLiteral = (node) => ({
        kind: 'array',
        elements: (node.elements || []).map((element) => (
            ts.isSpreadElement(element) ? { kind: 'unknown' } : describeExpression(element)
        )),
    });
    function describeExpression(expr) {
        if (!expr) return { kind: 'unknown' };
        if (ts.isParenthesizedExpression(expr)
            || ts.isAsExpression(expr)
            || ts.isTypeAssertionExpression(expr)
            || ts.isNonNullExpression(expr)
            || (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(expr))) {
            return describeExpression(expr.expression);
        }
        if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
            return { kind: 'function', signature: functionLike(expr) };
        }
        if (ts.isClassExpression(expr)) {
            return { kind: 'class', signature: classDescriptor(expr, expr.name?.text || 'default') };
        }
        if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr) || ts.isTemplateExpression(expr)) {
            return { kind: 'literal', literalType: 'string' };
        }
        if (ts.isNumericLiteral(expr)) return { kind: 'literal', literalType: 'number' };
        if (ts.isBigIntLiteral ? ts.isBigIntLiteral(expr) : expr.kind === ts.SyntaxKind.BigIntLiteral) {
            return { kind: 'literal', literalType: 'bigint' };
        }
        if (expr.kind === ts.SyntaxKind.TrueKeyword || expr.kind === ts.SyntaxKind.FalseKeyword) {
            return { kind: 'literal', literalType: 'boolean' };
        }
        if (expr.kind === ts.SyntaxKind.NullKeyword) return { kind: 'literal', literalType: 'null' };
        if (ts.isRegularExpressionLiteral(expr)) return { kind: 'literal', literalType: 'regexp' };
        if (ts.isObjectLiteralExpression(expr)) return describeObjectLiteral(expr);
        if (ts.isArrayLiteralExpression(expr)) return describeArrayLiteral(expr);
        return { kind: 'unknown' };
    }
    const variableDescriptors = (statement) => {
        const flags = statement.declarationList.flags;
        const declKind = flags & ts.NodeFlags.Const ? 'const' : flags & ts.NodeFlags.Let ? 'let' : 'var';
        const results = [];
        for (const declaration of statement.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name)) {
                results.push([declaration.name.text, {
                    kind: 'variable',
                    declKind,
                    typeText: declaration.type ? textOf(declaration.type) : '',
                    init: describeExpression(declaration.initializer),
                }]);
            } else {
                for (const name of collectBindingNames(declaration.name)) {
                    results.push([name, {
                        kind: 'variable',
                        declKind,
                        typeText: '',
                        init: { kind: 'unknown' },
                    }]);
                }
            }
        }
        return results;
    };
    const collectBindingNames = (nameNode) => {
        const names = [];
        const walk = (node) => {
            if (ts.isIdentifier(node)) {
                names.push(node.text);
            } else if (node && typeof node.forEachChild === 'function') {
                node.forEachChild((child) => walk(child));
            }
        };
        walk(nameNode);
        return names;
    };
    const exportedValue = (expr) => {
        const descriptor = describeExpression(expr);
        if (descriptor.kind === 'function') return { kind: 'function', overloads: [descriptor.signature] };
        if (descriptor.kind === 'class') return { kind: 'class', signature: descriptor.signature };
        if (descriptor.kind === 'literal' || descriptor.kind === 'object' || descriptor.kind === 'array') {
            return { kind: 'variable', declKind: 'const', typeText: '', init: descriptor };
        }
        if (descriptor.kind === 'unknown') {
            return { kind: 'raw', canonical: normalizeSignature(expr.getText(sourceFile)) };
        }
        return descriptor;
    };
    const exportsMap = new Map();
    const locals = new Map();
    const registerDeclaration = (name, descriptor) => addEntry(locals, name, descriptor);
    const registerExport = (name, descriptor) => addEntry(exportsMap, name, descriptor);
    for (const statement of sourceFile.statements) {
        if (ts.isFunctionDeclaration(statement)) {
            const name = statement.name?.text;
            const descriptor = { kind: 'function', overloads: [functionLike(statement)] };
            if (name) registerDeclaration(name, descriptor);
            if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
                if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) registerExport('default', descriptor);
                else if (name) registerExport(name, descriptor);
            }
        } else if (ts.isClassDeclaration(statement)) {
            const name = statement.name?.text;
            const descriptor = { kind: 'class', signature: classDescriptor(statement, name || 'default') };
            if (name) registerDeclaration(name, descriptor);
            if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
                if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) registerExport('default', descriptor);
                else if (name) registerExport(name, descriptor);
            }
        } else if (ts.isInterfaceDeclaration(statement)) {
            registerDeclaration(statement.name.text, interfaceDescriptor(statement));
            if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
                registerExport(statement.name.text, interfaceDescriptor(statement));
            }
        } else if (ts.isTypeAliasDeclaration(statement)) {
            registerDeclaration(statement.name.text, typeDescriptor(statement));
            if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
                registerExport(statement.name.text, typeDescriptor(statement));
            }
        } else if (ts.isEnumDeclaration(statement)) {
            registerDeclaration(statement.name.text, enumDescriptor(statement));
            if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
                registerExport(statement.name.text, enumDescriptor(statement));
            }
        } else if (ts.isVariableStatement(statement)) {
            const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
            for (const [name, descriptor] of variableDescriptors(statement)) {
                registerDeclaration(name, descriptor);
                if (exported) registerExport(name, descriptor);
            }
        } else if (ts.isModuleDeclaration(statement)) {
            const name = statement.name?.text;
            if (name) {
                const descriptor = { kind: 'raw', canonical: `namespace ${textOf(statement)}` };
                registerDeclaration(name, descriptor);
                if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) registerExport(name, descriptor);
            }
        }
    }
    for (const statement of sourceFile.statements) {
        if (ts.isExportDeclaration(statement)) {
            const moduleText = statement.moduleSpecifier ? textOf(statement.moduleSpecifier) : '';
            if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
                for (const element of statement.exportClause.elements) {
                    const exportedName = element.name.text;
                    const localName = element.propertyName ? element.propertyName.text : element.name.text;
                    if (moduleText) {
                        registerExport(exportedName, { kind: 'reexport', module: moduleText, local: localName });
                    } else if (locals.has(localName)) {
                        registerExport(exportedName, locals.get(localName));
                    } else {
                        registerExport(exportedName, { kind: 'raw', canonical: `local reference ${localName}` });
                    }
                }
            } else if (statement.exportClause && ts.isNamespaceExport(statement.exportClause)) {
                registerExport(statement.exportClause.name.text, { kind: 'namespace', module: moduleText });
            } else {
                registerExport(`*:${moduleText}`, { kind: 'namespace', module: moduleText });
            }
        } else if (ts.isExportAssignment(statement)) {
            const expression = statement.expression;
            let descriptor;
            if (ts.isIdentifier(expression) && locals.has(expression.text)) descriptor = locals.get(expression.text);
            else descriptor = exportedValue(expression);
            if (descriptor.kind === 'unknown' || descriptor.kind === 'literal' || descriptor.kind === 'object' || descriptor.kind === 'array') {
                descriptor = { kind: 'raw', canonical: `export assignment ${textOf(expression)}` };
            }
            if (statement.isExportEquals) registerExport('export=', descriptor);
            else registerExport('default', descriptor);
        } else if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression)) {
            const expr = statement.expression;
            if (expr.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(expr.left)) {
                const leftText = normalizeSignature(expr.left.getText(sourceFile));
                const rightDescriptor = exportedValue(expr.right);
                const matchExports = /^exports\.([A-Za-z_$][\w$]*)$/.exec(leftText);
                const matchModuleMember = /^module\.exports\.([A-Za-z_$][\w$]*)$/.exec(leftText);
                if (matchExports) registerExport(matchExports[1], rightDescriptor);
                else if (matchModuleMember) registerExport(matchModuleMember[1], rightDescriptor);
                else if (leftText === 'module.exports') {
                    if (ts.isObjectLiteralExpression(expr.right)) {
                        for (const [key, init] of describeObjectLiteral(expr.right).properties.entries()) {
                            if (init.kind === 'function') registerExport(key, { kind: 'function', overloads: [init.signature] });
                            else if (init.kind === 'class') registerExport(key, { kind: 'class', signature: init.signature });
                            else registerExport(key, { kind: 'variable', declKind: 'const', typeText: '', init });
                        }
                    } else {
                        registerExport('default', rightDescriptor);
                    }
                }
            }
        }
    }
    return exportsMap;
}

function extractRustExports(text) {
    const cleaned = String(text || '')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n\r]*/g, '');
    const entries = new Map();
    const add = (name, canonical) => addEntry(entries, name, { kind: 'raw', canonical });
    const fnRe = /(?:^|[\n;{])\s*pub\s+(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>{}]*>)?\s*\(([\s\S]*?)\)\s*(?:->\s*([^{;]+?))?\s*(?:\{|;|where)/g;
    let match;
    while ((match = fnRe.exec(cleaned))) {
        const params = normalizeSignature(match[2] || '').replace(/\b[A-Za-z_][A-Za-z0-9_]*\s*:(?!:)/g, ':');
        const returns = match[3] ? ` -> ${normalizeSignature(match[3])}` : '';
        add(match[1], `fn ${match[1]}(${params})${returns}`);
    }
    const itemRe = /(?:^|\n)\s*pub\s+(struct|enum|trait|type|const|static|mod)\s+([A-Za-z_][A-Za-z0-9_]*)([\s\S]*?)(?=;|\n\s*(?:pub\s+|\}|#|$))/g;
    while ((match = itemRe.exec(cleaned))) {
        add(match[2], `${match[1]} ${match[2]} ${normalizeSignature(match[3] || '')}`);
    }
    return entries;
}

function extractCHeaderExports(text) {
    const cleaned = String(text || '')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n\r]*/g, '');
    const entries = new Map();
    const add = (name, canonical) => addEntry(entries, name, { kind: 'raw', canonical });
    let match;
    const typedefRe = /typedef\s+(?:struct|enum|union)\b[^{;]*\{[\s\S]*?\}\s*([A-Za-z_][A-Za-z0-9_]*)\s*;/g;
    while ((match = typedefRe.exec(cleaned))) add(match[1], normalizeSignature(match[0]));
    const funcRe = /(?:^|\n)\s*([A-Za-z_][A-Za-z0-9_\s\*]*?)\b([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;{}]*)\)\s*;/g;
    while ((match = funcRe.exec(cleaned))) {
        const returnType = normalizeSignature(match[1]);
        if (!returnType || /^(?:typedef|return)$/.test(returnType)) continue;
        const params = normalizeSignature(match[3] || '').replace(/\b[A-Za-z_][A-Za-z0-9_]*\b(?=\s*(?:,|$))/g, '');
        add(match[2], `${returnType} ${match[2]}(${params})`);
    }
    const defineRe = /^\s*#define\s+([A-Za-z_][A-Za-z0-9_]*)\s*(.*)$/gm;
    while ((match = defineRe.exec(cleaned))) add(match[1], `#define ${match[1]} ${normalizeSignature(match[2])}`);
    return entries;
}

function extractFallbackExports(text) {
    const entries = new Map();
    const add = (name, canonical) => addEntry(entries, name, { kind: 'raw', canonical: normalizeSignature(canonical) });
    let match;
    const functionRe = /export\s+(default\s+)?(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)?\s*(?:<[^>]*>)?\s*\(([\s\S]*?)\)\s*(?::\s*([^{;]+?))?\s*\{/g;
    while ((match = functionRe.exec(text))) {
        const name = match[1] ? 'default' : match[3] || 'default';
        add(name, `${match[2] ? 'async ' : ''}function ${name}(${normalizeSignature(match[4] || '')})${match[5] ? `: ${normalizeSignature(match[5])}` : ''}`);
    }
    const variableRe = /export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*([^=;\n]+))?\s*(?:=|;|\n)/g;
    while ((match = variableRe.exec(text))) {
        add(match[2], `${match[1]} ${match[2]}${match[3] ? `: ${normalizeSignature(match[3])}` : ''}`);
    }
    const classRe = /export\s+(default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)?([^{]*)\{/g;
    while ((match = classRe.exec(text))) {
        const name = match[1] ? 'default' : match[2] || 'default';
        add(name, `class ${name} ${normalizeSignature(match[3] || '')}`);
    }
    const interfaceRe = /export\s+interface\s+([A-Za-z_$][\w$]*)([^{]*)\{([\s\S]*?)\n\}/g;
    while ((match = interfaceRe.exec(text))) {
        add(match[1], `interface ${match[1]} ${normalizeSignature(match[2])} { ${normalizeSignature(match[3])} }`);
    }
    const typeRe = /export\s+type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*=\s*([^;]+);/g;
    while ((match = typeRe.exec(text))) add(match[1], `type ${match[1]} = ${normalizeSignature(match[2])}`);
    const enumRe = /export\s+enum\s+([A-Za-z_$][\w$]*)\s*\{([\s\S]*?)\}/g;
    while ((match = enumRe.exec(text))) add(match[1], `enum ${match[1]} { ${normalizeSignature(match[2])} }`);
    const exportClauseRe = /export\s*\{([^}]*)\}/g;
    while ((match = exportClauseRe.exec(text))) {
        const clause = match[1].trim();
        if (!clause) continue;
        for (const part of clause.split(',')) {
            const pieces = part.trim().split(/\s+as\s+/);
            const exported = (pieces[1] || pieces[0] || '').trim();
            const local = (pieces[0] || '').trim();
            if (exported) add(exported, `reexport ${local}`);
        }
    }
    const defaultRe = /export\s+default\s+([^\n;]+)/g;
    while ((match = defaultRe.exec(text))) {
        if (!/^\s*(?:async\s+)?function|^\s*(?:abstract\s+)?class/.test(match[1])) {
            add('default', `export default ${normalizeSignature(match[1])}`);
        }
    }
    for (const matchExports of String(text || '').matchAll(/(?:^|\n)\s*exports\.([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)/g)) {
        add(matchExports[1], `exports.${matchExports[1]} = ${normalizeSignature(matchExports[2])}`);
    }
    return entries;
}

function extractExports(ts, fileName, text) {
    const lower = String(fileName || '').toLowerCase();
    if (lower.endsWith('.rs')) return extractRustExports(text);
    if (lower.endsWith('.h')) return extractCHeaderExports(text);
    if (ts) return createTypeScriptExtractor(ts, fileName, text);
    return extractFallbackExports(text);
}

function compareMemberLists(oldList, newList, compareOne) {
    if (oldList.length === 1 && newList.length === 1) return compareOne(oldList[0], newList[0]);
    const result = { level: 'none', details: [] };
    const used = new Set();
    const remainingOld = [];
    for (const oldMember of oldList) {
        const oldKey = JSON.stringify(oldMember);
        const exactIndex = newList.findIndex((member, index) => !used.has(index) && JSON.stringify(member) === oldKey);
        if (exactIndex >= 0) used.add(exactIndex);
        else remainingOld.push(oldMember);
    }
    for (const oldMember of remainingOld) {
        let best = null;
        for (let index = 0; index < newList.length; index += 1) {
            if (used.has(index)) continue;
            const compared = compareOne(oldMember, newList[index]);
            if (compared.level !== 'major') {
                best = { index, compared };
                break;
            }
        }
        if (best) {
            used.add(best.index);
            mergeResult(result, best.compared);
        } else {
            result.level = maxLevel(result.level, 'major');
            result.details.push('removed or changed overload');
        }
    }
    for (let index = 0; index < newList.length; index += 1) {
        if (used.has(index)) continue;
        result.level = maxLevel(result.level, 'minor');
        result.details.push('added overload');
    }
    return result;
}

function compareAccess(oldAccess, newAccess) {
    if (oldAccess === newAccess) return { level: 'none', details: [] };
    const order = { public: 2, protected: 1 };
    const result = { level: 'none', details: [] };
    if ((order[newAccess] || 0) > (order[oldAccess] || 0)) {
        result.level = 'minor';
        result.details.push('member became more accessible');
    } else {
        result.level = 'major';
        result.details.push('member became less accessible');
    }
    return result;
}

function compareClassMember(oldMember, newMember) {
    if (oldMember.kind !== newMember.kind) {
        return { level: 'major', details: [`changed member kind ${oldMember.kind} -> ${newMember.kind}`] };
    }
    const result = { level: 'none', details: [] };
    mergeResult(result, compareAccess(oldMember.access, newMember.access));
    if (oldMember.kind === 'property') {
        if (oldMember.abstract !== newMember.abstract) {
            result.level = maxLevel(result.level, newMember.abstract ? 'major' : 'minor');
            result.details.push('changed abstract member');
        }
        if (oldMember.type !== newMember.type) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed property type');
        }
        if (oldMember.optional !== newMember.optional) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed property optionality');
        }
        if (oldMember.readonly !== newMember.readonly) {
            result.level = maxLevel(result.level, oldMember.readonly ? 'minor' : 'major');
            result.details.push('changed property readonly');
        }
    } else if (oldMember.kind === 'method') {
        if (oldMember.optional !== newMember.optional) {
            result.level = maxLevel(result.level, newMember.optional ? 'minor' : 'major');
            result.details.push('changed method optionality');
        }
        if (oldMember.abstract !== newMember.abstract) {
            result.level = maxLevel(result.level, newMember.abstract ? 'major' : 'minor');
            result.details.push('changed abstract modifier');
        }
        mergeResult(result, compareFunctionSignature(oldMember.signature, newMember.signature));
    } else if (oldMember.kind === 'constructor') {
        mergeResult(result, compareFunctionSignature(oldMember.signature, newMember.signature));
    } else if (oldMember.kind === 'get' || oldMember.kind === 'set') {
        mergeResult(result, compareFunctionSignature(oldMember.signature, newMember.signature));
    } else if (oldMember.kind === 'index') {
        if (oldMember.text !== newMember.text) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed index signature');
        }
    }
    return result;
}

function compareClassSignature(oldSig, newSig) {
    const result = { level: 'none', details: [] };
    mergeResult(result, compareTypeParams(oldSig.typeParams, newSig.typeParams));
    if (oldSig.heritage !== newSig.heritage) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed class heritage');
    }
    if (oldSig.abstract !== newSig.abstract) {
        result.level = maxLevel(result.level, newSig.abstract ? 'major' : 'minor');
        result.details.push('changed class abstract modifier');
    }
    for (const [key, oldList] of oldSig.members.entries()) {
        if (!newSig.members.has(key)) {
            result.level = maxLevel(result.level, 'major');
            result.details.push(`removed member ${key}`);
            continue;
        }
        mergeResult(result, compareMemberLists(oldList, newSig.members.get(key), compareClassMember));
    }
    for (const [key, newList] of newSig.members.entries()) {
        if (oldSig.members.has(key)) continue;
        if (key === 'constructor') {
            const syntheticOld = [{
                kind: 'constructor',
                access: 'public',
                signature: { async: false, generator: false, typeParams: [], params: [], returnType: '' },
            }];
            mergeResult(result, compareMemberLists(syntheticOld, newList, compareClassMember));
            continue;
        }
        if (newList.some((member) => member.abstract)) {
            result.level = maxLevel(result.level, 'major');
            result.details.push(`added abstract member ${key}`);
        } else {
            result.level = maxLevel(result.level, 'minor');
            result.details.push(`added member ${key}`);
        }
    }
    return result;
}

function compareInterfaceMember(oldMember, newMember) {
    if (oldMember.kind !== newMember.kind) {
        return { level: 'major', details: [`changed member kind ${oldMember.kind} -> ${newMember.kind}`] };
    }
    const result = { level: 'none', details: [] };
    if (oldMember.kind === 'property') {
        if (oldMember.type !== newMember.type) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed property type');
        }
        if (oldMember.optional !== newMember.optional) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed property optionality');
        }
        if (oldMember.readonly !== newMember.readonly) {
            result.level = maxLevel(result.level, oldMember.readonly ? 'minor' : 'major');
            result.details.push('changed property readonly');
        }
    } else if (oldMember.kind === 'method') {
        if (oldMember.optional !== newMember.optional) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed method optionality');
        }
        mergeResult(result, compareFunctionSignature(oldMember.signature, newMember.signature));
    } else if (oldMember.kind === 'call' || oldMember.kind === 'construct') {
        mergeResult(result, compareFunctionSignature(oldMember.signature, newMember.signature));
    } else if (oldMember.kind === 'index') {
        if (oldMember.text !== newMember.text) {
            result.level = maxLevel(result.level, 'major');
            result.details.push('changed index signature');
        }
    }
    return result;
}

function compareInterfaceMembers(oldMembers, newMembers) {
    const result = { level: 'none', details: [] };
    for (const [key, oldList] of oldMembers.entries()) {
        if (!newMembers.has(key)) {
            result.level = maxLevel(result.level, 'major');
            result.details.push(`removed member ${key}`);
            continue;
        }
        mergeResult(result, compareMemberLists(oldList, newMembers.get(key), compareInterfaceMember));
    }
    for (const [key, newList] of newMembers.entries()) {
        if (oldMembers.has(key)) continue;
        for (const member of newList) {
            if (member.kind === 'property') {
                if (member.optional) {
                    result.level = maxLevel(result.level, 'minor');
                    result.details.push(`added optional property ${key}`);
                } else {
                    result.level = maxLevel(result.level, 'major');
                    result.details.push(`added required property ${key}`);
                }
            } else if (member.kind === 'method') {
                if (member.optional) {
                    result.level = maxLevel(result.level, 'minor');
                    result.details.push(`added optional method ${key}`);
                } else {
                    result.level = maxLevel(result.level, 'major');
                    result.details.push(`added required method ${key}`);
                }
            } else {
                result.level = maxLevel(result.level, 'minor');
                result.details.push(`added member ${key}`);
            }
        }
    }
    return result;
}

function compareInterfaceSignature(oldSig, newSig) {
    const result = { level: 'none', details: [] };
    mergeResult(result, compareTypeParams(oldSig.typeParams, newSig.typeParams));
    if (oldSig.heritage !== newSig.heritage) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed interface heritage');
    }
    mergeResult(result, compareInterfaceMembers(oldSig.members, newSig.members));
    return result;
}

function compareTypeSignature(oldSig, newSig) {
    const result = { level: 'none', details: [] };
    mergeResult(result, compareTypeParams(oldSig.typeParams, newSig.typeParams));
    if (oldSig.typeKind !== newSig.typeKind) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed type alias kind');
        return result;
    }
    if (oldSig.typeKind === 'literal') {
        mergeResult(result, compareInterfaceMembers(oldSig.members, newSig.members));
    } else if (oldSig.typeKind === 'union') {
        const oldSet = new Set(oldSig.members);
        const newSet = new Set(newSig.members);
        for (const member of oldSet) {
            if (!newSet.has(member)) {
                result.level = maxLevel(result.level, 'major');
                result.details.push('removed union member');
            }
        }
        for (const member of newSet) {
            if (!oldSet.has(member)) {
                result.level = maxLevel(result.level, 'minor');
                result.details.push('added union member');
            }
        }
    } else if (oldSig.text !== newSig.text) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed type alias');
    }
    return result;
}

function compareEnumSignature(oldSig, newSig) {
    const result = { level: 'none', details: [] };
    if (oldSig.isConst !== newSig.isConst) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed const enum modifier');
    }
    for (const [name, value] of oldSig.members.entries()) {
        if (!newSig.members.has(name)) {
            result.level = maxLevel(result.level, 'major');
            result.details.push(`removed enum member ${name}`);
        } else if (newSig.members.get(name) !== value) {
            result.level = maxLevel(result.level, 'major');
            result.details.push(`changed enum member ${name}`);
        }
    }
    for (const name of newSig.members.keys()) {
        if (!oldSig.members.has(name)) {
            result.level = maxLevel(result.level, 'minor');
            result.details.push(`added enum member ${name}`);
        }
    }
    return result;
}

function initTypeKey(desc) {
    if (!desc) return 'none';
    if (desc.kind === 'literal') return `literal:${desc.literalType}`;
    if (desc.kind === 'function') return 'function';
    if (desc.kind === 'class') return 'class';
    if (desc.kind === 'object') return 'object';
    if (desc.kind === 'array') return 'array';
    return desc.kind;
}

function compareInitDescriptor(oldDesc, newDesc) {
    if (!oldDesc || !newDesc) return { level: 'none', details: [] };
    if (oldDesc.kind === 'unknown' || newDesc.kind === 'unknown') return { level: 'none', details: [] };
    if (oldDesc.kind !== newDesc.kind) {
        return { level: 'major', details: [`changed value kind ${oldDesc.kind} -> ${newDesc.kind}`] };
    }
    if (oldDesc.kind === 'literal') {
        if (oldDesc.literalType !== newDesc.literalType) {
            return { level: 'major', details: [`changed literal type ${oldDesc.literalType} -> ${newDesc.literalType}`] };
        }
        return { level: 'none', details: [] };
    }
    if (oldDesc.kind === 'function') return compareFunctionSignature(oldDesc.signature, newDesc.signature);
    if (oldDesc.kind === 'class') return compareClassSignature(oldDesc.signature, newDesc.signature);
    if (oldDesc.kind === 'object') {
        const result = { level: 'none', details: [] };
        for (const [key, oldValue] of oldDesc.properties.entries()) {
            if (!newDesc.properties.has(key)) {
                result.level = maxLevel(result.level, 'major');
                result.details.push(`removed property ${key}`);
            } else {
                const compared = compareInitDescriptor(oldValue, newDesc.properties.get(key));
                mergeResult(result, compared);
            }
        }
        for (const key of newDesc.properties.keys()) {
            if (!oldDesc.properties.has(key)) {
                result.level = maxLevel(result.level, 'minor');
                result.details.push(`added property ${key}`);
            }
        }
        return result;
    }
    if (oldDesc.kind === 'array') {
        const result = { level: 'none', details: [] };
        const oldTypes = new Set((oldDesc.elements || []).map(initTypeKey));
        const newTypes = new Set((newDesc.elements || []).map(initTypeKey));
        for (const type of oldTypes) {
            if (!newTypes.has(type)) {
                result.level = maxLevel(result.level, 'major');
                result.details.push(`removed array element type ${type}`);
            }
        }
        for (const type of newTypes) {
            if (!oldTypes.has(type)) {
                result.level = maxLevel(result.level, 'minor');
                result.details.push(`added array element type ${type}`);
            }
        }
        return result;
    }
    return { level: 'none', details: [] };
}

function compareVariableSignature(oldSig, newSig) {
    const result = { level: 'none', details: [] };
    if (oldSig.declKind !== newSig.declKind) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed declaration kind');
    }
    if (oldSig.typeText !== newSig.typeText) {
        result.level = maxLevel(result.level, 'major');
        result.details.push('changed variable type');
        return result;
    }
    if (!oldSig.typeText) {
        mergeResult(result, compareInitDescriptor(oldSig.init, newSig.init));
    }
    return result;
}

function effectiveExport(descriptor) {
    if (descriptor && descriptor.kind === 'variable' && !descriptor.typeText && descriptor.init) {
        if (descriptor.init.kind === 'function') {
            return { kind: 'function', overloads: [descriptor.init.signature] };
        }
        if (descriptor.init.kind === 'class') {
            return { kind: 'class', signature: descriptor.init.signature };
        }
    }
    return descriptor;
}

function compareExportDescriptor(oldDescriptor, newDescriptor) {
    const oldValue = effectiveExport(oldDescriptor);
    const newValue = effectiveExport(newDescriptor);
    if (!oldValue || !newValue) return { level: 'major', details: ['changed export'] };
    if (oldValue.kind !== newValue.kind) {
        return { level: 'major', details: [`changed export kind ${oldValue.kind} -> ${newValue.kind}`] };
    }
    if (oldValue.kind === 'function') return compareFunctionOverloads(oldValue.overloads, newValue.overloads);
    if (oldValue.kind === 'class') return compareClassSignature(oldValue.signature, newValue.signature);
    if (oldValue.kind === 'interface') return compareInterfaceSignature(oldValue, newValue);
    if (oldValue.kind === 'type') return compareTypeSignature(oldValue, newValue);
    if (oldValue.kind === 'enum') return compareEnumSignature(oldValue, newValue);
    if (oldValue.kind === 'variable') return compareVariableSignature(oldValue, newValue);
    if (oldValue.kind === 'reexport' || oldValue.kind === 'namespace') {
        if (oldValue.module !== newValue.module || oldValue.local !== newValue.local) {
            return { level: 'major', details: ['changed re-export'] };
        }
        return { level: 'none', details: [] };
    }
    if (oldValue.kind === 'raw') {
        if (oldValue.canonical !== newValue.canonical) {
            return { level: 'major', details: ['changed raw API signature'] };
        }
        return { level: 'none', details: [] };
    }
    return { level: 'none', details: [] };
}

function classifyApiMap(oldMap, newMap, prefix) {
    let level = 'none';
    const details = [];
    for (const [name, oldDescriptor] of oldMap.entries()) {
        if (!newMap.has(name)) {
            level = maxLevel(level, 'major');
            details.push(`${prefix}removed export ${name}`);
            continue;
        }
        const result = compareExportDescriptor(oldDescriptor, newMap.get(name));
        level = maxLevel(level, result.level);
        for (const detail of result.details) details.push(`${prefix}export ${name}: ${detail}`);
    }
    for (const name of newMap.keys()) {
        if (!oldMap.has(name)) {
            level = maxLevel(level, 'minor');
            details.push(`${prefix}added export ${name}`);
        }
    }
    return { level, details };
}

function classifyJsonApiValue(oldValue, newValue, path) {
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) return { level: 'none', details: [] };
    if (oldValue === undefined) return { level: 'minor', details: [`${path} added`] };
    if (newValue === undefined) return { level: 'major', details: [`${path} removed`] };
    if (oldValue && newValue && typeof oldValue === 'object' && typeof newValue === 'object'
        && !Array.isArray(oldValue) && !Array.isArray(newValue)) {
        let level = 'none';
        const details = [];
        const keys = new Set([...Object.keys(oldValue), ...Object.keys(newValue)]);
        for (const key of keys) {
            const result = classifyJsonApiValue(oldValue[key], newValue[key], `${path}.${key}`);
            level = maxLevel(level, result.level);
            details.push(...result.details);
        }
        return { level, details };
    }
    if (Array.isArray(oldValue) && Array.isArray(newValue)) {
        const oldSet = new Set(oldValue.map((value) => JSON.stringify(value)));
        const newSet = new Set(newValue.map((value) => JSON.stringify(value)));
        let level = 'none';
        const details = [];
        for (const value of oldSet) {
            if (!newSet.has(value)) {
                level = maxLevel(level, 'major');
                details.push(`${path} removed entry`);
            }
        }
        for (const value of newSet) {
            if (!oldSet.has(value)) {
                level = maxLevel(level, 'minor');
                details.push(`${path} added entry`);
            }
        }
        return { level, details };
    }
    return { level: 'major', details: [`${path} changed`] };
}

function classifyPackageJsonApi(oldText, newText) {
    let oldData;
    let newData;
    try {
        oldData = JSON.parse(oldText);
        newData = JSON.parse(newText);
    } catch {
        return { level: 'none', details: [] };
    }
    let level = 'none';
    const details = [];
    for (const field of ['main', 'module', 'types', 'typings', 'type', 'exports', 'imports', 'bin', 'browser', 'engines']) {
        const result = classifyJsonApiValue(oldData[field], newData[field], `package.json ${field}`);
        level = maxLevel(level, result.level);
        details.push(...result.details);
    }
    return { level, details };
}

function readTreeText(root, tree, filePath) {
    try {
        return git(root, ['show', `${tree}:${filePath}`]);
    } catch {
        return null;
    }
}

function changedFiles(root, baseTree, currentTree, scope, excludes, diffExcludes) {
    const excludeSpecs = excludes.map((pattern) => `:(exclude,glob)${pattern}`);
    const output = git(root, ['diff', '--name-status', '-M', baseTree, currentTree, '--', scope, ...diffExcludes, ...excludeSpecs]);
    const changes = [];
    for (const row of output.split('\n')) {
        if (!row.trim()) continue;
        const parts = row.split('\t');
        const code = parts[0] ? parts[0][0] : '';
        if (code === 'R' || code === 'C') changes.push({ status: code, oldPath: parts[1], newPath: parts[2] });
        else changes.push({ status: code, oldPath: code === 'A' ? null : parts[1], newPath: code === 'D' ? null : parts[1] });
    }
    return changes;
}

function workspaceHasSource(root, tree, scope) {
    try {
        const output = git(root, ['ls-tree', '-r', '--name-only', tree, '--', scope]);
        return output.split('\n').some((filePath) => filePath && isSourceFile(filePath));
    } catch {
        return false;
    }
}

export function analyzeChangeSemantics(root, baseTree, currentTree, target, config, diffExcludes = []) {
    const ts = loadTypeScript(root);
    let level = 'none';
    const details = [];
    const packageJsonPath = `${target.scope}/package.json`;
    for (const change of changedFiles(root, baseTree, currentTree, target.scope, config.exclude, diffExcludes)) {
        if (change.oldPath === packageJsonPath || change.newPath === packageJsonPath) {
            const oldText = change.oldPath ? readTreeText(root, baseTree, packageJsonPath) : null;
            const newText = change.newPath ? readTreeText(root, currentTree, packageJsonPath) : null;
            if (oldText !== null && newText !== null) {
                const result = classifyPackageJsonApi(oldText, newText);
                level = maxLevel(level, result.level);
                details.push(...result.details);
            } else if (oldText !== null) {
                level = maxLevel(level, 'major');
                details.push('package.json removed');
            } else if (newText !== null) {
                level = maxLevel(level, 'minor');
                details.push('package.json added');
            }
            continue;
        }
        const oldPath = change.oldPath;
        const newPath = change.newPath;
        const oldScript = oldPath && isApiSourceFile(oldPath, target.scope);
        const newScript = newPath && isApiSourceFile(newPath, target.scope);
        if (!oldScript && !newScript) continue;
        const oldText = oldScript ? readTreeText(root, baseTree, oldPath) : null;
        const newText = newScript ? readTreeText(root, currentTree, newPath) : null;
        if (oldScript && oldText === null) continue;
        if (newScript && newText === null) continue;
        const oldMap = oldScript ? extractExports(ts, oldPath, oldText) : new Map();
        const newMap = newScript ? extractExports(ts, newPath, newText) : new Map();
        const result = classifyApiMap(oldMap, newMap, `${newPath || oldPath}: `);
        level = maxLevel(level, result.level);
        details.push(...result.details);
    }
    const hasSourceFiles = workspaceHasSource(root, baseTree, target.scope) || workspaceHasSource(root, currentTree, target.scope);
    return { level, details, hasScriptFiles: hasSourceFiles };
}
