# net-ip-watch

`net-ip-watch` 是一个零依赖、CLI 优先的 Node.js IP 变化监控工具。它默认盯的是公网出口 IP，也支持切换到本地网卡模式，适合这些场景：

- 切换 Wi-Fi、热点、VPN 或代理后，确认公网出口 IP 是否变化
- 只盯某张本地网卡，观察虚拟网卡、隧道网卡或物理网卡地址变化
- 在终端里持续运行，变化时直接收到提示，而不是自己再写事件处理逻辑

检测到变化时，工具会：

- 在终端输出变化详情
- 触发终端响铃
- 在 macOS 上尝试发送系统通知

## 和 `J-Chaniotis/ip-monitor` 的区别

| 维度 | `net-ip-watch` | `J-Chaniotis/ip-monitor` |
| --- | --- | --- |
| 主要形态 | 开箱即用 CLI，Node API 作为附加能力 | 面向代码集成的监听库 |
| 监控目标 | 公网出口 IP + 本地网卡 IP | 主要围绕公网 IP 变化 |
| 提醒方式 | 终端输出、响铃、macOS 通知 | 由调用方监听事件后自行处理 |
| 适合场景 | 开发者本机、VPN 切换、命令行排障 | 应用内嵌、二次开发 |
| 容错能力 | 内置多个公网 IP provider，失败自动回退 | 更偏库式接入，由业务决定外围体验 |

如果你的目标是“装上就能盯”，`net-ip-watch` 更直接；如果你的目标是“嵌到自己的应用里”，库式方案会更灵活。

## 安装

要求 Node.js 18 及以上。

全局安装：

```bash
npm install -g net-ip-watch
```

直接临时执行：

```bash
npx net-ip-watch --once
```

## CLI 用法

默认持续监控公网出口 IP：

```bash
net-ip-watch
```

只查看当前公网 IP：

```bash
net-ip-watch --once
```

自定义轮询间隔，单位秒：

```bash
net-ip-watch --interval 2
```

切换到本地网卡模式：

```bash
net-ip-watch --target local
```

只盯指定网卡，可重复传入，也可逗号分隔：

```bash
net-ip-watch --target local --interface en0
net-ip-watch --target local --interface en0,utun0
```

查看帮助：

```bash
net-ip-watch --help
```

## 行为说明

- 默认监控的是公网出口 IP，也就是外部网站看到的你的地址
- 公网 IP 查询内置多个回显服务，某一个服务短暂失败时会自动回退
- `--target local` 模式下会过滤回环地址和 IPv6 的 `fe80::` 链路本地地址
- 如果你的机器上有 VPN、虚拟网卡或隧道网卡，建议配合 `--interface en0` 这类参数缩小监控范围
- macOS 之外的平台不会报错，只是不会发送系统通知

## 作为库使用

包根导出的是监控相关函数，适合你在脚本里复用：

```js
const {
  alertIpChange,
  collectLocalIPs,
  collectPublicIPs,
  startMonitoring
} = require("net-ip-watch");
```

如果你只是想知道当前公网出口 IP：

```js
const { collectPublicIPs } = require("net-ip-watch");

async function main() {
  const entries = await collectPublicIPs();
  console.log(entries);
}

main().catch(console.error);
```
