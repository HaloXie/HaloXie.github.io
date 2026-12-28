---
title: "参数才到一半，`rm -rf /` 已经通过了校验"
description: "工具参数是一段段到的 JSON，界面要边到边显示。半截参数怎么解析，为什么解析出来的结果只能看、不能执行"
date: 2026-12-28 08:15:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-streaming-partial-json
permalink: /learn/build-pi-agent/pi-streaming-partial-json/
categories: [AI]
tags: [ai-agent, pi, streaming]
image:
  path: /assets/img/pi-streaming-partial-json/cover.webp
  alt: "拆除工人只接到半张图纸就举起了锤子，另外半张还在传真机里慢慢吐出来"
toc: true
---

模型想清理一个缓存目录，要调用的命令是 `rm -rf /tmp/demo/cache`。参数通过网络一段段到达，某个瞬间，程序手里只有这些：

```text
{"command":"rm -rf /
```

用一个能容忍残缺的解析器去读，结果是：

```text
{"command":"rm -rf /"}
```

字段名对，类型对，必填项也在。拿工具的参数定义去校验，通过。

我把这条参数在每个位置都断了一次：35 个断点里，`JSON.parse` 一个都解析不了，修补以后有 **24 个能通过校验**，其中包括 `rm -rf /`、`rm -rf /tmp` 和 `rm -rf /tmp/demo`。

那为什么还要写这样的解析器？因为界面需要它。

## 不修补，界面就只能干等

模型写一个 200 行的文件，整份内容都装在工具参数里。等参数收完再显示，用户就得对着不动的屏幕干等，不知道它在写什么，也没法在写偏的时候早点喊停。

模型接口给的是一串碎片：`{"pa`、`th": "sr`、`c/a.ts"`……每来一段，就要回答一次“到现在为止，参数是什么”。

`mini-pi` 的解析器只有一条原则：读到哪，算到哪。

```text
收到 {"path
显示 {}
收到 {"path":"src
显示 {"path":"src"}
收到 {"path":"src/a.ts","content":
显示 {"path":"src/a.ts"}
收到 {"path":"src/a.ts","content":"say(\"你好\");\n
显示 {"path":"src/a.ts","content":"say(\"你好\");\n"}
```

键还没收完，或者值还没开始，这一项就先不出现。字符串没收完，先给已有的部分。唯一麻烦的是转义：碎片可能正好断在 `\n` 的反斜杠后面，或者 `\u4f60` 的中间。这时把半个转义先扣下，等下一段，否则屏幕上会闪过一个多余的反斜杠。

写完以后，我拿四段 JSON 在每个位置各断一次，和 Pi 1.12.0 的 `StreamingJsonParser` 比。262 个断点里 261 个结果相同，剩下一个是 `-12.5e`：指数还没写出来，Pi 先显示 `-12.5`，我的先不显示。

## 预览和执行，用两个解析器

危险不在修补，在于把修补的结果拿去用。所以同一份文字要读两遍，两遍的规矩相反：

| | 什么时候 | 遇到残缺 | 结果给谁 |
| --- | --- | --- | --- |
| 预览 | 每来一段 | 尽量给个样子 | 屏幕 |
| 收尾 | 全部收完 | 报错 | 校验和执行 |

收尾时用严格的 `JSON.parse`，从头完整地读一遍原文：

```ts
try {
  const args: unknown = JSON.parse(json.trim() || "{}");
  if (!isObject(args)) throw new Error("参数不是对象");
  call.arguments = args;
} catch (error) {
  const args = message.stopReason === "length" ? parsePartialJson(json) : {};
  call.arguments = isObject(args) ? args : {};
  broken ??= `${call.name} 的参数不是合法 JSON：${(error as Error).message}`;
}
```

`length` 那一行是个例外：回复写到长度上限被截断时，留下半截参数，但外层的循环会拦住这条回复里的所有调用，一个都不执行。为什么要留，第 06 课有一组意外的数据。

其他情况下解析不了，整条回复就算出错，原因就是上面记下的 `broken`。停止原因是 `length` 时不看它。

**猜出来的参数只能给人看，要执行的参数必须来自完整的原文。**

Pi 也用两个解析器。收尾函数的[注释](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/json-parse.ts#L98-L120)特意写明，它和预览用的那个不同，绝不保留没解析完的那半截。同样断在 `rm -rf /`，它收尾时给出的是空参数，加一条错误：

```text
Pi 的预览：{"command":"rm -rf /"}
Pi 收尾时：{"arguments":{},"argumentsError":"Unterminated string in JSON at position 20 …"}
```

Pi 比 `mini-pi` 多一个 `argumentsError` 字段，校验时会把“JSON 哪里坏了、你发来的原文是什么”一起告诉模型，让它重写。`mini-pi` 的消息里没有这个字段，只能把整条回复算作出错，少给了模型一次自己改正的机会。

为什么非要一个单独的字段，只给空对象不行吗？设想一个 `ls` 工具，目录是可选的，不填就列当前目录。参数坏了、变成 `{}`，校验照样通过，工具会认真地列出一个没人要的目录。空对象本身也可以是一份合法的参数。

## 每来一段就从头读，会越来越慢

第一版的预览很直接：每来一段，把手里的全部文字重新解析一遍。写小文件时毫无感觉，于是我用逐渐变大的文件去试，每段 4 个字符：

| 文件大小 | 每段都从头解析 | 长了 2% 才解析 | Pi：接着上次读 |
| ---: | ---: | ---: | ---: |
| 10 KB | 58 ms | 2 ms | 1 ms |
| 20 KB | 232 ms | 4 ms | 1 ms |
| 40 KB | 898 ms | 8 ms | 1 ms |
| 80 KB | **3478 ms** | 16 ms | 2 ms |

文件大一倍，时间变成四倍。80 KB 的文件一共来了两万多段，开头那几行就被重读了两万多遍。这三秒半是纯计算，会和画界面、响应按键抢同一个线程。

`mini-pi` 用了一个偷懒的办法：收到的文字比上次解析时多出 2%，才重新解析。文件越大，两次解析隔得越远，预览最多落后 2%。对着一个飞快滚动的文件，很难看出来。

Pi 的做法更彻底，[559 行的解析器](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/streaming-json.ts#L1-L34)记住自己读到哪、停在哪一层，新来的字接着往下读，每个字只读一遍。

它还处理了一笔更隐蔽的开销。界面拿到的每份预览都不能再变，否则就会出现[第 03 课](/learn/build-pi-agent/pi-turn-events/)那种“收着的消息自己变长”的事。不变就要拷贝，而拷贝一个几千项的数组，每次也要几千步。Pi 给拷贝设了预算：来的字越多，攒下的额度越多；额度不够，就先返回上一份预览。所以它的预览有时也会落后一点，和我的 2% 是同一种取舍。

第 03 课末尾提到的那笔开销，这里也量了一次：`mini-pi` 每个碎片都深拷贝整条消息，处理完 80 KB 的文件，算上解析一共 130 到 160 毫秒（跑了 3 次）。摊到两万多个碎片上，可以先不管。

## 碎片有多碎，要看是谁在发

我一直按“每段 4 个字符”测。换成真模型，同样是读文件的调用，经过本地网关各试一次：`gpt-5.4-mini` 两个调用一共分 8 段到达，Claude Haiku 5.5 一个调用分 3 段到达。

所以别假设碎片有固定的大小，也别假设一次从网络里读出来的都是完整的字。汉字在 UTF-8 里通常占 3 个字节，网络包可能正好切在中间。解码时要告诉 `TextDecoder` 后面还有（`{ stream: true }`），它才会把半个字留到下一次，否则屏幕上会出现 `�`。我给它写了一条测试，专门把“你”字从中间切开。

现在参数能边到边看，收完以后程序再严格读一遍。但这些碎片长什么样、停止原因叫什么，每家接口都不一样。下一课把两家的差异抹平。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/04-partial-json.ts        # 约 15 秒，大半花在那个慢的版本上
node lessons/04-partial-json.ts whole  # 深拷贝加解析的总耗时
node --test "src/model/*.test.ts"
```

解析器在 `src/model/partial-json.ts`，把碎片拼成消息的代码在 `src/model/assemble.ts`。真模型的段数来自第 05 课的脚本。表里的毫秒数是 3 次的中位数，会随机器变化；“大一倍、慢四倍”不会。

## 参考资料

- Pi 1.12.0，[`streaming-json.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/streaming-json.ts#L1-L34)：规则、开销和拷贝预算都写在开头的注释里。
- Pi 1.12.0，[`json-parse.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/json-parse.ts#L98-L149)：收尾用的严格解析，和旧的预览解析。
- MDN，[`TextDecoder.decode()`](https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder/decode)：`stream` 选项。
