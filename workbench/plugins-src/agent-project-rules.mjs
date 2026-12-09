import fs from 'node:fs';
import path from 'node:path';

export const readProjectSkillTool = {
  name: 'read_project_skill',
  description: '读取当前工程内已发现的 Skill。默认读取 SKILL.md，也可按正文链接读取该技能目录内的文本参考资料。返回 next_offset 时可继续读。',
  inputSchema: {
    type: 'object',
    properties: {
      skill: {type: 'string', description: '工程技能清单中的技能 ID'},
      path: {type: 'string', description: '相对于该技能目录的文件路径，默认 SKILL.md'},
      offset: {type: 'integer', minimum: 0, description: '上一页返回的 next_offset，默认 0'},
    },
    required: ['skill'],
    additionalProperties: false,
  },
};

function isWithin(directory, target) {
  const relative = path.relative(directory, target);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function scopedPath(directory, target, type) {
  if (!isWithin(directory, target)) return null;
  try {
    const resolved = fs.realpathSync(target);
    if (path.relative(target, resolved) !== '') return null;
    const stat = fs.statSync(resolved);
    return (type === 'file' ? stat.isFile() : stat.isDirectory()) ? resolved : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'ELOOP') return null;
    throw error;
  }
}

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function skillDescription(text) {
  const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const description = frontmatter?.[1].match(/^description:[ \t]*(.*)((?:\r?\n[ \t]+[^\r\n]*)*)/m);
  if (description) {
    const value = /^[|>][+-]?$/.test(description[1]) ? description[2].trim().replace(/\s+/g, ' ') : description[1].trim();
    if (value) return value.replace(/^(['"])(.*)\1$/, '$2').slice(0, 1000);
  }
  return '读取 SKILL.md 查看使用条件。';
}

export function projectAgentRules(root) {
  const directory = fs.realpathSync(root);
  const agentsFile = scopedPath(directory, path.join(directory, 'AGENTS.md'), 'file');
  const rules = agentsFile ? readText(agentsFile) : '';
  const skills = new Map();
  const skillsDirectory = scopedPath(directory, path.join(directory, '.agents', 'skills'), 'directory');
  if (skillsDirectory) {
    for (const id of fs.readdirSync(skillsDirectory).sort()) {
      const skillDirectory = scopedPath(skillsDirectory, path.join(skillsDirectory, id), 'directory');
      if (!skillDirectory) continue;
      const entry = scopedPath(skillDirectory, path.join(skillDirectory, 'SKILL.md'), 'file');
      if (entry) skills.set(id, {directory: skillDirectory, description: skillDescription(readText(entry))});
    }
  }
  return {
    rules,
    catalog: [...skills].map(([id, {description}]) => ({id, description})),
    readSkill({skill, path: file = 'SKILL.md', offset = 0}) {
      const entry = skills.get(skill);
      if (!entry) throw Error('当前工程没有该技能');
      // Recheck the directory on each call in case the project files changed during the turn.
      const currentSkillsDirectory = scopedPath(directory, skillsDirectory, 'directory');
      const skillDirectory = currentSkillsDirectory && scopedPath(currentSkillsDirectory, entry.directory, 'directory');
      if (!skillDirectory || typeof file !== 'string' || /[:\0]/.test(file) || path.isAbsolute(file) ||
          file.split(/[\\/]/).includes('..')) throw Error('请指定技能目录内的相对文件路径');
      if (!Number.isSafeInteger(offset) || offset < 0) throw Error('文件读取位置无效');
      const target = scopedPath(skillDirectory, path.resolve(skillDirectory, file), 'file');
      if (!target) throw Error('技能目录内没有该文件');
      const text = readText(target);
      if (text.includes('\0')) throw Error('技能资料须为文本文件');
      if (offset > text.length) throw Error('文件读取位置超出正文');
      let end = Math.min(offset + 12000, text.length);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      return {skill, path: file, content: text.slice(offset, end), next_offset: end < text.length ? end : null};
    },
  };
}
