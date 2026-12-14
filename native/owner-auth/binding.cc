#include <node_api.h>
#include <cstdint>
#include <cstring>
#include <string>

// Called on a worker. No password, PIN, or biometric data crosses this boundary.
const char* verifyOwner(uintptr_t owner, const std::u16string& reason);

struct Request {
  napi_async_work work{};
  napi_deferred deferred{};
  uintptr_t owner{};
  std::u16string reason;
  const char* result = "unavailable";
};

static void execute(napi_env, void* data) {
  auto& request = *static_cast<Request*>(data);
  request.result = verifyOwner(request.owner, request.reason);
}

static void complete(napi_env env, napi_status status, void* data) {
  auto* request = static_cast<Request*>(data);
  napi_value value;
  napi_create_string_utf8(env, status == napi_ok ? request->result : "unavailable",
                          NAPI_AUTO_LENGTH, &value);
  napi_resolve_deferred(env, request->deferred, value);
  napi_delete_async_work(env, request->work);
  delete request;
}

static napi_value verify(napi_env env, napi_callback_info info) {
  size_t count = 2, bytes = 0, length = 0;
  napi_value args[2], promise, name;
  void* handle = nullptr;
  char16_t reason[256]{};
  if (napi_get_cb_info(env, info, &count, args, nullptr, nullptr) != napi_ok ||
      count != 2 || napi_get_buffer_info(env, args[0], &handle, &bytes) != napi_ok ||
      !handle || bytes != sizeof(uintptr_t) ||
      napi_get_value_string_utf16(env, args[1], reason, 256, &length) != napi_ok ||
      !length || length >= 255) {
    napi_throw_type_error(env, nullptr, "Invalid authentication request");
    return nullptr;
  }
  auto* request = new Request();
  std::memcpy(&request->owner, handle, bytes);
  request->reason.assign(reason, length);
  if (napi_create_promise(env, &request->deferred, &promise) != napi_ok ||
      napi_create_string_utf8(env, "Passport owner verification", NAPI_AUTO_LENGTH, &name) != napi_ok ||
      napi_create_async_work(env, nullptr, name, execute, complete, request, &request->work) != napi_ok ||
      napi_queue_async_work(env, request->work) != napi_ok) {
    if (request->work) napi_delete_async_work(env, request->work);
    delete request;
    napi_throw_error(env, nullptr, "Cannot start owner verification");
    return nullptr;
  }
  return promise;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "verify", NAPI_AUTO_LENGTH, verify, nullptr, &fn);
  napi_set_named_property(env, exports, "verify", fn);
  return exports;
}
