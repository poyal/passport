#include <windows.h>
#include <UserConsentVerifierInterop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.UI.h>
#include <chrono>
#include <string>

using namespace winrt::Windows::Foundation;
using namespace winrt::Windows::Security::Credentials::UI;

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
