// 保存済みの文字サイズを描画前に反映し、標準サイズで一瞬表示されるのを防ぐ（src/App.tsx と同じキー）
try {
  var f = localStorage.getItem("bb-hyogo-bot:font-size");
  if (f === "large" || f === "xlarge") document.documentElement.dataset.fontSize = f;
} catch (e) {}
