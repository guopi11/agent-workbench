import MarkdownIt from 'markdown-it'

// html: false —— 模型输出不允许原样插入 HTML，防止 XSS
const md = new MarkdownIt({ html: false, linkify: true, breaks: true })

export function renderMarkdown(text: string) {
  return md.render(text || '')
}
