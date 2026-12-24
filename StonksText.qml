import QtQuick

// Plain text by default so tickers, company names, list names, and remote
// payloads containing "<" or "&" never parse as Qt AutoText markup.
Text {
  textFormat: Text.PlainText
}
