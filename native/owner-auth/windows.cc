#include <windows.h>
#include <imm.h>
#include <UserConsentVerifierInterop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.UI.h>
#include <chrono>
#include <string>

using namespace winrt::Windows::Foundation;
using namespace winrt::Windows::Security::Credentials::UI;

// The IME context belongs to the focused Chromium child window. Never send a
// simulated Hangul key or change the user's keyboard layout.
bool passwordInput(uintptr_t owner, bool begin) {
  struct Saved {
    HWND root, focus;
    HIMC context;
    HKL layout;
    DWORD conversion;
  };
  static Saved saved{};
  HWND root = reinterpret_cast<HWND>(owner);
  if (!begin && root != saved.root) return false;
  const Saved previous = saved;
  saved = {};
  HWND focus = begin ? GetFocus() : previous.focus;
  if (!focus || GetAncestor(focus, GA_ROOT) != root ||
      GetWindowThreadProcessId(focus, nullptr) != GetCurrentThreadId() ||
      (begin && GetForegroundWindow() != root)) return false;
  const HKL layout = GetKeyboardLayout(0);
  if (PRIMARYLANGID(LOWORD(reinterpret_cast<ULONG_PTR>(layout))) != LANG_KOREAN)
    return false;
  HIMC context = ImmGetContext(focus);
  if (!context) return false;
  DWORD conversion = 0, sentence = 0;
  bool changed = false;
  if (ImmGetOpenStatus(context) && ImmGetConversionStatus(context, &conversion, &sentence)) {
    if (begin && (conversion & IME_CMODE_NATIVE)) {
      const DWORD english = conversion & ~IME_CMODE_NATIVE;
      if (ImmSetConversionStatus(context, english, sentence)) {
        saved = {root, focus, context, layout, conversion};
        changed = true;
      }
    } else if (!begin && context == previous.context && layout == previous.layout &&
               conversion == (previous.conversion & ~IME_CMODE_NATIVE)) {
      changed = !!ImmSetConversionStatus(context, previous.conversion, sentence);
    }
  }
  ImmReleaseContext(focus, context);
  return changed;
}

const char* verifyOwner(uintptr_t owner, const std::u16string& reason) {
  const HWND hwnd = reinterpret_cast<HWND>(owner);
  DWORD pid = 0;
  if (!GetWindowThreadProcessId(hwnd, &pid) || pid != GetCurrentProcessId())
    return "unavailable";
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    struct Cleanup { ~Cleanup() { winrt::uninit_apartment(); } } cleanup;
    if (UserConsentVerifier::CheckAvailabilityAsync().get() !=
        UserConsentVerifierAvailability::Available)
      return "unavailable";
    auto interop = winrt::get_activation_factory<UserConsentVerifier, IUserConsentVerifierInterop>();
    winrt::hstring prompt(std::wstring(reason.begin(), reason.end()));
    IAsyncOperation<UserConsentVerificationResult> operation{nullptr};
    winrt::check_hresult(interop->RequestVerificationForWindowAsync(
        hwnd, reinterpret_cast<HSTRING>(winrt::get_abi(prompt)),
        winrt::guid_of<decltype(operation)>(), winrt::put_abi(operation)));
    if (operation.wait_for(std::chrono::seconds(90)) != winrt::Windows::Foundation::AsyncStatus::Completed) {
      operation.Cancel();
      return "cancelled";
    }
    switch (operation.GetResults()) {
      case UserConsentVerificationResult::Verified: return "verified";
      case UserConsentVerificationResult::Canceled: return "cancelled";
      case UserConsentVerificationResult::RetriesExhausted: return "cancelled";
      default: return "unavailable";
    }
  } catch (...) {
    return "unavailable";
  }
}
