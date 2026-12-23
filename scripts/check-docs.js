#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

// 历史菜谱允许全拼连写；新菜谱推荐按词使用连字符，例如 fanqie-tudou-dun-niunan。
const SLUG_PATTERN = /^[a-z]+(?:-[a-z]+)*$/;
const REQUIRED_SECTIONS = ['材料', '配料', '制作步骤'];
const OPTIONAL_SECTIONS = ['注意事项'];
const RECIPE_SECTIONS = new Set([...REQUIRED_SECTIONS, ...OPTIONAL_SECTIONS]);

function stripScalar(raw) {
  let value = raw.trim().replace(/,$/, '').trim();
  const first = value[0];
  const last = value[value.length - 1];

  if (value.length >= 2 && ((first === '"' && last === '"') || (first === "'" && last === "'"))) {
    value = value.slice(1, -1);
  }

  return value;
}

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);

  if (!match) {
    return { present: false, title: null, body: content };
  }

  const titleMatch = match[1].match(/^\s*title\s*:\s*(.+?)\s*$/m);

  return {
    present: true,
    title: titleMatch ? stripScalar(titleMatch[1]) : null,
    body: content.slice(match[0].length),
  };
}

function parseSections(body) {
  const sections = [];
  let current = null;

  for (const line of body.split(/\r?\n/)) {
    const heading = line.match(/^#{2,6}\s+(.+?)\s*#*\s*$/);

    if (heading) {
      current = { title: heading[1].trim(), lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }

  return sections.map(section => ({
    title: section.title,
    hasContent: section.lines.join('\n').replace(/<!--[\s\S]*?-->/g, '').trim().length > 0,
  }));
}

function checkRecipes(root = path.resolve(__dirname, '..')) {
  const errors = [];
  const warnings = [];
  const menuDir = path.join(root, 'docs', 'menu');
  const mapsPath = path.join(menuDir, 'maps.js');
  let maps;

  try {
    maps = require(mapsPath);
  } catch (error) {
    errors.push(`无法读取菜名注册表 docs/menu/maps.js：${error.message}`);
    return { fileCount: 0, errors, warnings };
  }

  if (!maps || typeof maps !== 'object' || Array.isArray(maps)) {
    errors.push('docs/menu/maps.js 必须导出一个“文件名: 菜名”的对象');
    return { fileCount: 0, errors, warnings };
  }

  const slugs = fs.readdirSync(menuDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
    .map(entry => entry.name.slice(0, -3))
    .sort();
  const slugSet = new Set(slugs);
  const titleOwners = new Map();

  for (const [slug, rawTitle] of Object.entries(maps)) {
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';

    if (!SLUG_PATTERN.test(slug)) {
      errors.push(`docs/menu/maps.js: 文件名「${slug}」只能使用小写英文字母，并用连字符分词`);
    }

    if (!title) {
      errors.push(`docs/menu/maps.js: 「${slug}」的菜名不能为空`);
    } else if (titleOwners.has(title)) {
      errors.push(`docs/menu/maps.js: 菜名「${title}」重复，同时对应「${titleOwners.get(title)}」和「${slug}」`);
    } else {
      titleOwners.set(title, slug);
    }

    if (!slugSet.has(slug)) {
      errors.push(`docs/menu/maps.js: 「${slug}」没有对应的 docs/menu/${slug}.md`);
    }
  }

  for (const slug of slugs) {
    const relativePath = `docs/menu/${slug}.md`;
    const hasMapping = Object.prototype.hasOwnProperty.call(maps, slug);
    const mappedTitle = hasMapping && typeof maps[slug] === 'string' ? maps[slug].trim() : '';
    let content;

    if (!hasMapping) {
      errors.push(`${relativePath}: 未在 docs/menu/maps.js 中登记菜名`);
    }

    try {
      content = fs.readFileSync(path.join(menuDir, `${slug}.md`), 'utf8');
    } catch (error) {
      errors.push(`${relativePath}: 读取失败：${error.message}`);
      continue;
    }

    const frontmatter = parseFrontmatter(content);

    if (!frontmatter.present) {
      warnings.push(`${relativePath}: 缺少 frontmatter`);
    } else if (!frontmatter.title) {
      warnings.push(`${relativePath}: frontmatter 缺少 title`);
    } else if (mappedTitle && frontmatter.title !== mappedTitle) {
      errors.push(`${relativePath}: frontmatter 标题「${frontmatter.title}」与菜名映射「${mappedTitle}」不一致`);
    }

    const h1Match = frontmatter.body.match(/^#\s+(.+?)\s*#*\s*$/m);
    const h1 = h1Match ? h1Match[1].trim() : '';

    if (!h1) {
      warnings.push(`${relativePath}: 缺少一级标题`);
    } else if (mappedTitle && !h1.includes(mappedTitle)) {
      errors.push(`${relativePath}: 一级标题「${h1}」与菜名映射「${mappedTitle}」不一致`);
    }

    const sections = parseSections(frontmatter.body);
    const sectionTitles = new Set(sections.map(section => section.title));

    for (const required of REQUIRED_SECTIONS) {
      if (!sectionTitles.has(required)) {
        warnings.push(`${relativePath}: 缺少章节「${required}」`);
      }
    }

    for (const section of sections) {
      if (RECIPE_SECTIONS.has(section.title) && !section.hasContent) {
        warnings.push(`${relativePath}: 章节「${section.title}」为空`);
      }
    }
  }

  return { fileCount: slugs.length, errors, warnings };
}

function main() {
  const args = process.argv.slice(2);
  const unknownArgs = args.filter(arg => arg !== '--strict');

  if (unknownArgs.length > 0) {
    console.error('用法：node scripts/check-docs.js [--strict]');
    process.exitCode = 1;
    return;
  }

  const strict = args.includes('--strict');
  const { fileCount, errors, warnings } = checkRecipes();

  console.log(`已检查 ${fileCount} 个菜谱文件：${errors.length} 个错误，${warnings.length} 个提醒`);

  if (errors.length > 0) {
    console.error('\n错误：');
    errors.forEach(error => console.error(`- ${error}`));
  }

  if (warnings.length > 0) {
    console.log('\n提醒：');
    warnings.forEach(warning => console.log(`- ${warning}`));
  }

  if (errors.length > 0 || (strict && warnings.length > 0)) {
    console.error(strict && errors.length === 0
      ? '\n严格校验未通过：请先处理以上提醒。'
      : '\n校验未通过。');
    process.exitCode = 1;
    return;
  }

  console.log(warnings.length > 0
    ? '\n校验通过。提醒项不影响当前检查，内容补充完成后可运行 npm run docs:check:strict。'
    : '\n校验通过。');
}

if (require.main === module) {
  main();
}

module.exports = { checkRecipes, parseFrontmatter, parseSections };
