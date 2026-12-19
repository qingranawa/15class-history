import { mkdir, readdir, copyFile, writeFile } from 'node:fs/promises';

const root = new URL('../.ui-review/', import.meta.url);
await mkdir(root, { recursive: true });
if (process.env.UI_REVIEW_TARGET) await copyFile(process.env.UI_REVIEW_TARGET, new URL('confirmed-login-design.png', root));
const before = new Set(await readdir(new URL('before/', root)));
const after = await readdir(new URL('after/', root));
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const image = (path, label) => `<figure><figcaption>${escape(label)}</figcaption><a href="${encodeURI(path)}"><img loading="lazy" src="${encodeURI(path)}" alt="${escape(label)}"></a></figure>`;
const pairs = after.filter((file) => file.endsWith('.png')).map((file) => `<section><h2>${escape(file.slice(0, -4))}</h2><div class="pair">${before.has(file) ? image(`before/${file}`, '修改前') : '<p>修改前无对应交互状态</p>'}${image(`after/${file}`, '修改后')}</div></section>`).join('');
const states = await readdir(new URL('states/', root));
await writeFile(new URL('index.html', root), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>班史 UI 视觉验收</title><style>body{font:16px/1.5 system-ui,sans-serif;background:#20201f;color:#eee;margin:2rem}section{margin:2rem 0;border-top:1px solid #555;padding-top:1rem}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}figure{margin:0;min-width:0}img{width:100%;height:auto;border:1px solid #555}figcaption{margin:.5rem 0;color:#bbb}a{color:#f09c8a}@media(max-width:700px){.pair{grid-template-columns:1fr}}</style><h1>班史 UI 视觉验收</h1><p>截图由 Chromium 渲染，使用隔离的本地验收数据。点击图片查看原尺寸。</p>${process.env.UI_REVIEW_TARGET ? `<section><h2>登录页设计对照</h2><div class="pair">${image('confirmed-login-design.png', '已确认设计稿')}${image('after/login-1440-dark.png', '修改后浏览器截图')}</div></section>` : ''}${pairs}<section><h2>业务状态</h2><div class="pair">${states.filter((f) => f.endsWith('.png')).map((f) => image(`states/${f}`, f)).join('')}</div></section></html>`);
console.log('视觉对照页已生成。');
