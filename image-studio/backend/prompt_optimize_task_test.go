package backend

import (
	"strings"
	"testing"
)

func TestPromptInstructionDefaultsToOptimize(t *testing.T) {
	// task 留空、是 optimize，或者是认不出来的值，行为都和以前一样。
	for _, task := range []string{"", "optimize", "OPTIMIZE", "  ", "nonsense"} {
		instruction, inputText := promptInstructionFor(task, "generate", "", " 一只猫 ")
		if instruction != promptOptimizeInstruction {
			t.Fatalf("task=%q 应该走优化指令，得到 %q", task, instruction)
		}
		if inputText != "Original prompt:\n一只猫" {
			t.Fatalf("task=%q 的用户消息不对: %q", task, inputText)
		}
	}
}

func TestPromptInstructionEditAppendsReferenceNote(t *testing.T) {
	instruction, _ := promptInstructionFor("", "edit", "", "把背景换掉")
	if !strings.HasPrefix(instruction, promptOptimizeInstruction) {
		t.Fatalf("图生图应该在优化指令后面追加，得到 %q", instruction)
	}
	if !strings.Contains(instruction, "preserve edit intent") {
		t.Fatalf("图生图少了参考图那句: %q", instruction)
	}
}

func TestPromptInstructionDescribeUnchanged(t *testing.T) {
	instruction, inputText := promptInstructionFor("", "describe", "", "")
	if instruction != promptDescribeInstruction {
		t.Fatalf("反推指令被改了: %q", instruction)
	}
	if inputText != "为所附图片反推一段可用于重新生成相似画面的完整提示词。" {
		t.Fatalf("反推的用户消息不对: %q", inputText)
	}
}

func TestPromptInstructionTranslatePicksTargetLanguage(t *testing.T) {
	cases := map[string]string{
		"en":                 "into English.",
		"EN-US":              "into English.",
		"english":            "into English.",
		"zh":                 "into Simplified Chinese.",
		"zh-CN":              "into Simplified Chinese.",
		"simplified chinese": "into Simplified Chinese.",
	}
	for language, want := range cases {
		instruction, inputText := promptInstructionFor("translate", "generate", language, " 一只猫 {A|B} ")
		if !strings.Contains(instruction, want) {
			t.Fatalf("targetLanguage=%q 应该含 %q，得到 %q", language, want, instruction)
		}
		if !strings.HasPrefix(instruction, "Translate the user's text ") {
			t.Fatalf("targetLanguage=%q 的直译指令开头不对: %q", language, instruction)
		}
		// 直译不扩写，且变量写法要原样保留。
		if !strings.Contains(instruction, "do not expand") || !strings.Contains(instruction, "{A|B}") {
			t.Fatalf("targetLanguage=%q 的直译规则缺东西: %q", language, instruction)
		}
		if inputText != "Text to translate:\n一只猫 {A|B}" {
			t.Fatalf("targetLanguage=%q 的用户消息不对: %q", language, inputText)
		}
	}
}

func TestPromptInstructionTranslateUnknownTargetLetsModelDecide(t *testing.T) {
	// 认不出目标语言时不能猜错方向，交给模型按内容判断。
	for _, language := range []string{"", "  ", "fr", "日本語"} {
		instruction, _ := promptInstructionFor("translate", "generate", language, "a cat")
		if !strings.Contains(instruction, "into English if it is mostly Chinese, otherwise into Simplified Chinese") {
			t.Fatalf("targetLanguage=%q 应该让模型自己定方向，得到 %q", language, instruction)
		}
	}
}

func TestPromptInstructionTranslateIgnoresModeAndDescribe(t *testing.T) {
	// 直译不管在哪个模式下都只翻译：不追加参考图那句，也不会被 describe 抢走。
	for _, mode := range []string{"generate", "edit", "describe"} {
		instruction, inputText := promptInstructionFor("translate", mode, "en", "把背景换掉")
		if strings.Contains(instruction, "preserve edit intent") || instruction == promptDescribeInstruction {
			t.Fatalf("mode=%q 的直译指令串台了: %q", mode, instruction)
		}
		if inputText != "Text to translate:\n把背景换掉" {
			t.Fatalf("mode=%q 的用户消息不对: %q", mode, inputText)
		}
	}
}

func TestIsTranslateTask(t *testing.T) {
	for _, task := range []string{"translate", "TRANSLATE", " Translate "} {
		if !isTranslateTask(task) {
			t.Fatalf("%q 应该算直译", task)
		}
	}
	for _, task := range []string{"", "optimize", "describe", "translated"} {
		if isTranslateTask(task) {
			t.Fatalf("%q 不该算直译", task)
		}
	}
}
