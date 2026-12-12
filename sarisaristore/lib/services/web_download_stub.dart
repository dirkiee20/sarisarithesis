/// Phones save files to storage instead; this is never called there.
void downloadInBrowser(String content, String fileName) {
  throw UnsupportedError('Browser downloads are only available on the web.');
}
