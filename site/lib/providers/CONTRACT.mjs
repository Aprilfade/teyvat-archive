/**
 * Provider 契约（给以后接入别的游戏用）
 *
 * 每个 provider 是一个 .mjs 文件，默认导出：
 *   export const id = '<名字>';                       // 与 games.json 的 provider 字段对应
 *   export async function load(config, ctx) { ... }    // 返回 { channels, storyMap, notes }
 *
 * ctx = { gameRoot }  // 该游戏资料根目录的绝对路径
 *
 * 返回结构（归一化后）：
 *   channels: [{
 *     key, label, groupLabel,
 *     entries: [{ id, title, group: string[], tags: string[], updated, url, sections: [{name, text}] }]
 *   }]
 *   storyMap: [{ chapter, act, title, region, version, id, video, status }] | null
 *   notes: [{ path, title, kind }]   // path 相对 gameRoot
 *
 * 只要实现这个形状，前端和 API 不用改一行。
 */
export const CONTRACT = 'see comments above';
