// The reason a macOS recognition error gives the page, and the error's own domain and code as its detail, so a failure
// with no named reason still says what macOS reported instead of a bare "service". Plain C, unit-tested off a Mac
// (test/speech-error.test.ts).
#ifndef DF_SPEECH_ERROR_H
#define DF_SPEECH_ERROR_H

#include <stdio.h>
#include <string.h>

/** Room for "<domain> <code>": the bridge takes a detail of at most 95 characters. */
#define DF_ERROR_DETAIL_SIZE 96

/**
 * kAFAssistantErrorDomain 1110: no speech was heard. kLSRErrorDomain 201: Siri and Dictation are turned off in System
 * Settings, which every recognition on this Mac needs, on the device or on Apple's servers. NSURLErrorDomain: Apple's
 * servers could not be reached. Anything else is the service's, with its detail.
 */
static inline const char *DFErrorCode(const char *domain, long code) {
  if (strcmp(domain, "kAFAssistantErrorDomain") == 0 && code == 1110) return "no-speech";
  if (strcmp(domain, "kLSRErrorDomain") == 0 && code == 201) return "dictation-mac";
  if (strcmp(domain, "NSURLErrorDomain") == 0) return "network";
  return "service";
}

/**
 * "<domain> <code>", the domain cut short so the whole fits in `size`, and any character the bridge does not take in a
 * domain (anything but letters, digits, '.', '-' and '_') written as '_', so the page always gets the event.
 */
static inline void DFErrorDetail(char *out, size_t size, const char *domain, long code) {
  char number[24];
  int digits = snprintf(number, sizeof(number), " %ld", code);
  size_t room = size - 1 - (size_t)digits;
  size_t length = 0;
  for (; domain[length] != '\0' && length < room; length++) {
    char c = domain[length];
    int allowed = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-' ||
                  c == '_';
    out[length] = allowed ? c : '_';
  }
  if (length == 0) out[length++] = '_';
  snprintf(out + length, size - length, "%s", number);
}

#endif
