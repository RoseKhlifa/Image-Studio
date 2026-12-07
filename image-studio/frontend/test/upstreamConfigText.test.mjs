import assert from "node:assert/strict";
import test from "node:test";

const textLib = await import("../src/lib/upstreamConfigText.ts");
const transfer = await import("../src/lib/upstreamConfigTransfer.ts");

const parseText = textLib.parseUpstreamConfigText;

// 群公告式的一大段话：地址取第一个 http(s) 的，后面的官网、文档、群号都不算。
test("a group announcement gives up its address and key", () => {
  const announcement = [
    "【云中中转站 · 开业公告】",
    "新站上线，接口地址 https://api.yunzhong.example.com ，直接填到客户端里就能用。",
    "充值和余额查询走 https://pay.yunzhong.example.com/shop ，使用教程见 https://docs.yunzhong.example.com/guide 。",
    "每日免费 token：200000，超出按量计费。",
    "你的专属 Key：sk-9fK2wQ7bR4tY6uI8oP0aS1dF3gH5jK7l",
    "有问题加群 123456789，或者私聊管理员。",
  ].join("\r\n");

  assert.deepEqual(parseText(announcement), {
    baseURL: "https://api.yunzhong.example.com",
    apiKey: "sk-9fK2wQ7bR4tY6uI8oP0aS1dF3gH5jK7l",
  });
});

test("the plain 地址 / Key pair works, with the address normalized", () => {
  assert.deepEqual(parseText("地址：https://relay.example.com/v1  Key：sk-abcdef0123456789abcdef"), {
    baseURL: "https://relay.example.com",
    apiKey: "sk-abcdef0123456789abcdef",
  });
  // 结尾的 /v1 和多余斜杠都按站点根地址处理。
  assert.equal(parseText("https://api.foo.example.com/v1/ sk-1122334455667788").baseURL, "https://api.foo.example.com");
  assert.equal(parseText("https://api.foo.example.com// sk-1122334455667788").baseURL, "https://api.foo.example.com");
});

test("中文和全角标点紧跟在地址后面也不会粘进地址", () => {
  assert.equal(parseText("地址是 https://api.biaodian.example.com，Key 是 sk-aabbccdd11223344").baseURL, "https://api.biaodian.example.com");
  assert.equal(parseText("用 https://api.biaodian.example.com。记住别填接口路径。sk-aabbccdd11223344").baseURL, "https://api.biaodian.example.com");
  assert.equal(parseText("（https://api.biaodian.example.com）sk-aabbccdd11223344").baseURL, "https://api.biaodian.example.com");
  assert.equal(parseText("[中转](https://api.biaodian.example.com), key: sk-aabbccdd11223344").baseURL, "https://api.biaodian.example.com");
});

test("全角冒号的标签也认，Key 不一定是 sk- 开头", () => {
  assert.deepEqual(parseText("中转地址：https://api.quanjiao.example.com\n令牌：Qjt-7h2k9m4p6s8v1x3z5c7b"), {
    baseURL: "https://api.quanjiao.example.com",
    apiKey: "Qjt-7h2k9m4p6s8v1x3z5c7b",
  });
  assert.equal(parseText("https://api.quanjiao.example.com\n密钥：Mk-20261207abcdef").apiKey, "Mk-20261207abcdef");
  assert.equal(parseText("https://api.quanjiao.example.com\nAPI_KEY=Ak-20261207abcdef").apiKey, "Ak-20261207abcdef");
  assert.equal(parseText("https://api.quanjiao.example.com\napi key: Bk-20261207abcdef").apiKey, "Bk-20261207abcdef");
});

test("Key 两边的引号会被剥掉（英文和全角都算）", () => {
  assert.deepEqual(parseText("apikey = \"sk-11AAbb22CCdd33EEff44\"\nbase_url = 'https://api.yinhao.example.com/v1'"), {
    baseURL: "https://api.yinhao.example.com",
    apiKey: "sk-11AAbb22CCdd33EEff44",
  });
  assert.equal(parseText("https://api.yinhao.example.com 密钥：「sk-aabbccdd11223344」").apiKey, "sk-aabbccdd11223344");
  assert.equal(parseText("https://api.yinhao.example.com 密钥：“Nk-aabbccdd1122”").apiKey, "Nk-aabbccdd1122");
  assert.equal(parseText("https://api.yinhao.example.com 令牌:'Pk-aabbccdd1122'").apiKey, "Pk-aabbccdd1122");
});

test("地址里带 sk- 的站点不会被当成 Key，额度那种纯数字也不会", () => {
  assert.deepEqual(parseText("https://sk-relaystation.example.com 令牌：Rk-7h2k9m4p6s8v"), {
    baseURL: "https://sk-relaystation.example.com",
    apiKey: "Rk-7h2k9m4p6s8v",
  });
  // 「每日 token：200000」只是额度，接着往后找真正的 Key。
  assert.equal(parseText("https://api.edu.example.com 每日 token：200000 密钥：Sk-7h2k9m4p6s8v").apiKey, "Sk-7h2k9m4p6s8v");
  assert.equal(parseText("https://api.edu.example.com 每日 token：200000").apiKey, "");
});

test("只认出一半时留空，由调用方报错", () => {
  assert.deepEqual(parseText("群里发的 Key：sk-9fK2wQ7bR4tY6uI8oP0aS1dF3gH5jK7l"), {
    baseURL: "",
    apiKey: "sk-9fK2wQ7bR4tY6uI8oP0aS1dF3gH5jK7l",
  });
  assert.deepEqual(parseText("新站地址 https://api.yibian.example.com 自己注册拿 key"), {
    baseURL: "https://api.yibian.example.com",
    apiKey: "",
  });
  assert.deepEqual(parseText("api.noscheme.example.com 密钥：Tk-7h2k9m4p6s8v"), {
    baseURL: "",
    apiKey: "Tk-7h2k9m4p6s8v",
  });
  assert.deepEqual(parseText(""), { baseURL: "", apiKey: "" });
});

// ---- parseUpstreamConfigImportFile 的回落 ----

test("parseUpstreamConfigImportFile falls back to text and marks the source", () => {
  const parsed = transfer.parseUpstreamConfigImportFile([
    "周卡用户看这里！",
    "地址：https://api.zhoukia.example.com/v1",
    "Key：sk-9fK2wQ7bR4tY6uI8oP0aS1dF3gH5jK7l",
  ].join("\n"));

  assert.equal(parsed.source, "text");
  assert.equal(parsed.activeProfileId, "template-1");
  assert.deepEqual(parsed.profiles, [
    {
      id: "template-1",
      name: "api.zhoukia.example.com",
      provider: "openai",
      apiMode: "images",
      responsesTransport: "sse",
      requestPolicy: "openai",
      imagesNewAPICompat: false,
      allowInsecureConnection: false,
      baseURL: "https://api.zhoukia.example.com",
      textModelID: "",
      imageModelID: "",
      reasoningEffort: "xhigh",
      concurrencyLimit: 0,
      createdAt: parsed.profiles[0].createdAt,
      apiKey: "sk-9fK2wQ7bR4tY6uI8oP0aS1dF3gH5jK7l",
    },
  ]);
});

test("parseUpstreamConfigImportFile says which half is missing", () => {
  assert.throws(
    () => transfer.parseUpstreamConfigImportFile("Key：sk-9fK2wQ7bR4tY6uI8oP0aS1dF3gH5jK7l"),
    /没找到上游地址/,
  );
  assert.throws(
    () => transfer.parseUpstreamConfigImportFile("新站地址 https://api.yibian.example.com 自己注册拿 key"),
    /没找到 API Key/,
  );
  // 完全认不出来：说清支持的 JSON，也说清能直接粘普通文字。
  assert.throws(
    () => transfer.parseUpstreamConfigImportFile("今天群里没人说话"),
    /没认出上游地址和 API Key[\s\S]*普通文字/,
  );
  assert.throws(
    () => transfer.parseUpstreamConfigImportFile(JSON.stringify({ version: 1, profiles: [] })),
    /暂不支持这类 JSON[\s\S]*普通文字/,
  );
});

// ---- 原来支持的三种 JSON 一个都没变 ----

test("the exported config file still imports unchanged", () => {
  const parsed = transfer.parseUpstreamConfigImportFile(JSON.stringify({
    version: 1,
    activeProfileId: "p-2",
    aiProfileId: "p-2",
    profiles: [
      {
        id: "p-2",
        name: "备用",
        apiMode: "images",
        responsesTransport: "sse",
        requestPolicy: "compat",
        imagesNewAPICompat: true,
        allowInsecureConnection: true,
        baseURL: " https://img.example.com/ ",
        textModelID: "ignored",
        imageModelID: "gpt-image-2",
        reasoningEffort: "medium",
        concurrencyLimit: 5.9,
        fallbackProfileId: "backup-1",
        createdAt: 10,
        lastUsedAt: 11,
        apiKey: " sk-backup ",
      },
    ],
  }));

  // JSON 那几条路径不带 source，所以返回值的形状和以前一模一样。
  assert.notEqual(parsed.source, "text");
  assert.deepEqual(parsed, {
    activeProfileId: "p-2",
    aiProfileId: "p-2",
    profiles: [
      {
        id: "p-2",
        name: "备用",
        apiMode: "images",
        responsesTransport: "sse",
        requestPolicy: "compat",
        imagesNewAPICompat: true,
        allowInsecureConnection: true,
        baseURL: "https://img.example.com",
        textModelID: "ignored",
        imageModelID: "gpt-image-2",
        reasoningEffort: "medium",
        concurrencyLimit: 5,
        fallbackProfileId: "backup-1",
        createdAt: 10,
        lastUsedAt: 11,
        apiKey: "sk-backup",
      },
    ],
  });
});

test("the newapi_channel_conn template still imports unchanged", () => {
  const parsed = transfer.parseUpstreamConfigImportFile(JSON.stringify({
    _type: "newapi_channel_conn",
    key: "sk-newapi",
    url: "https://api.linzefeng.top",
  }));

  assert.notEqual(parsed.source, "text");
  assert.equal(parsed.activeProfileId, "template-1");
  assert.deepEqual(parsed.profiles, [
    {
      id: "template-1",
      name: "NewAPI · api.linzefeng.top",
      apiMode: "images",
      responsesTransport: "sse",
      requestPolicy: "openai",
      imagesNewAPICompat: false,
      allowInsecureConnection: false,
      baseURL: "https://api.linzefeng.top",
      textModelID: "",
      imageModelID: "",
      reasoningEffort: "xhigh",
      concurrencyLimit: 0,
      createdAt: parsed.profiles[0].createdAt,
      apiKey: "sk-newapi",
    },
  ]);
  // 认出是 newapi 模板、只是内容不全的，照旧直接报错，不走文字识别。
  assert.throws(
    () => transfer.parseUpstreamConfigImportFile(JSON.stringify({ _type: "newapi_channel_conn", url: "https://api.linzefeng.top" })),
    /newapi 模板缺少 key 或 url/,
  );
});

test("the OpenCode provider template still imports unchanged", () => {
  const parsed = transfer.parseUpstreamConfigImportFile(JSON.stringify({
    provider: {
      openai: {
        options: { baseURL: "https://gptcodex.top/v1", apiKey: "sk-opencode" },
        models: {
          "gpt-5.2": { name: "GPT-5.2", variants: { low: {}, medium: {}, high: {}, xhigh: {} } },
          "gpt-5.5": { name: "GPT-5.5", variants: { low: {}, medium: {}, high: {}, xhigh: {} } },
        },
      },
    },
  }));

  assert.notEqual(parsed.source, "text");
  assert.equal(parsed.activeProfileId, "template-1");
  assert.deepEqual(parsed.profiles, [
    {
      id: "template-1",
      name: "OpenCode · openai · gptcodex.top",
      apiMode: "images",
      responsesTransport: "sse",
      requestPolicy: "openai",
      imagesNewAPICompat: false,
      allowInsecureConnection: false,
      baseURL: "https://gptcodex.top",
      textModelID: "gpt-5.5",
      imageModelID: "",
      reasoningEffort: "xhigh",
      concurrencyLimit: 0,
      createdAt: parsed.profiles[0].createdAt,
      apiKey: "sk-opencode",
    },
  ]);
});

test("a fenced JSON block is still unwrapped before anything else", () => {
  const parsed = transfer.parseUpstreamConfigImportFile("```json\n{\"_type\":\"newapi_channel_conn\",\"key\":\"sk-fenced\",\"url\":\"https://api.fenced.example.com/v1\"}\n```");
  assert.notEqual(parsed.source, "text");
  assert.equal(parsed.profiles[0].baseURL, "https://api.fenced.example.com");
  assert.equal(parsed.profiles[0].apiKey, "sk-fenced");
});
