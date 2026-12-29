# 普通练习参考证据

在仓库根目录、项目依赖就绪后运行以下命令。

```sh
node scripts/export-practice-references.cjs
node --test --test-concurrency=1 scripts/practice-references.test.cjs
pnpm test:automation
```

第一条命令向标准输出写入一个 UTF-8 JSON 数组。每个元素是一次 `/collect/` 的完整 JSON 请求体，顶层仅含 `course_references`。本地验证时逐个使用数组元素。脚本只用内置合成页面和 XML，运行实际解析器、页面运行器、框架消息转发和请求体构造，替换资源读取、控件操作和网络传输。

| 来源 | 样例 | 参考值 |
| --- | --- | --- |
| ET | 单选、多选、下拉、判断、填空 | `2`、`1,3`、`2`、`T`、`live` |
| DATA_SOLUTION | 选择、填空 | `Early morning`、`leaves` |
| MANIFEST | 单选、多选、填空 | `East`、`Pear、Apple`、`rises` |

选择题的 `options` 按页面控件顺序排列。ET 选择题的控制器位置从 0 开始，传输位置从 1 开始。ET 下拉题以教材键精确匹配 `choiceN`，排除空占位项后再计算位置。旧版 XML 选项按标识符和标签绑定，按页面顺序输出多选文本。DATA_SOLUTION 仅接受选项组中唯一的教材标记。多处标记无法表达为该题型的单个选项时跳过。

题干与明确标注的共享材料分开保存为 `context` 和 `context_text`。未识别的材料布局、同一行的多个独立控件、重复选项、缺少教材键、超限或含敏感字段的证据可能被跳过。采集不新增资源读取、导航或补答，合成回归不验证真实教材布局及服务端入库结果。
