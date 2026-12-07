// ADR-0590: the part of Node v24.16.0 src/node_url.cc (BindingData::Parse, CanParse, Update,
// UpdateComponents) that lib/internal/url.js reaches from the isolate guest's URL and
// URLSearchParams, over Node's own deps/ada. V8 glue becomes a C ABI: strings in as UTF-8 (the
// caller's Utf8Value), the href and the components out through module state, read by
// packages/isolate-guest/src/guest/node-url/ada.ts. Statements kept in node_url.cc's order.
#include <cstdint>
#include <cstdlib>
#include <new>
#include <string>
#include <string_view>

#include "ada.h"

namespace {

std::string href_out;
uint32_t components_out[9];
// Set when an allocation fails: the module then traps (no exceptions here) and the caller drops
// this instance (ada.ts).
volatile uint32_t out_of_memory = 0;

// node_url.h url_update_action.
enum url_update_action {
  kProtocol = 0,
  kHost = 1,
  kHostname = 2,
  kPort = 3,
  kUsername = 4,
  kPassword = 5,
  kPathname = 6,
  kSearch = 7,
  kHash = 8,
  kHref = 9,
};

void UpdateComponents(const ada::url_components& components,
                      const ada::scheme::type type) {
  components_out[0] = components.protocol_end;
  components_out[1] = components.username_end;
  components_out[2] = components.host_start;
  components_out[3] = components.host_end;
  components_out[4] = components.port;
  components_out[5] = components.pathname_start;
  components_out[6] = components.search_start;
  components_out[7] = components.hash_start;
  components_out[8] = type;
}

[[noreturn]] void Exhausted() {
  out_of_memory = 1;
  __builtin_trap();
}

}  // namespace

// libc++'s throwing operator new aborts without a mark under -fno-exceptions: these mark first.
void* operator new(size_t size) {
  void* p = std::malloc(size == 0 ? 1 : size);
  if (p == nullptr) Exhausted();
  return p;
}
void* operator new[](size_t size) { return operator new(size); }
void operator delete(void* p) noexcept { std::free(p); }
void operator delete[](void* p) noexcept { std::free(p); }
void operator delete(void* p, size_t) noexcept { std::free(p); }
void operator delete[](void* p, size_t) noexcept { std::free(p); }

extern "C" {

// Input buffers; 0 = exhausted (the caller throws, nothing was called).
char* rifty_alloc(size_t size) { return static_cast<char*>(std::malloc(size == 0 ? 1 : size)); }
void rifty_free(char* p) { std::free(p); }
uint32_t rifty_out_of_memory() { return out_of_memory; }
const char* rifty_href_data() { return href_out.data(); }
size_t rifty_href_size() { return href_out.size(); }
const uint32_t* rifty_components() { return components_out; }

// BindingData::Parse: 1 = parsed (href and components set), 0 = the base or the input failed.
int32_t rifty_parse(const char* input, size_t input_size, const char* base_data,
                    size_t base_size, int32_t has_base) {
  ada::result<ada::url_aggregator> base;
  ada::url_aggregator* base_pointer = nullptr;
  if (has_base) {
    base = ada::parse<ada::url_aggregator>(std::string_view(base_data, base_size));
    if (!base) return 0;
    base_pointer = &base.value();
  }
  auto out =
      ada::parse<ada::url_aggregator>(std::string_view(input, input_size), base_pointer);
  if (!out) return 0;
  UpdateComponents(out->get_components(), out->type);
  href_out = std::string(out->get_href());
  return 1;
}

// BindingData::CanParse.
int32_t rifty_can_parse(const char* input, size_t input_size, const char* base_data,
                        size_t base_size, int32_t has_base) {
  std::string_view input_view(input, input_size);
  if (has_base) {
    std::string_view base_view(base_data, base_size);
    return ada::can_parse(input_view, &base_view);
  }
  return ada::can_parse(input_view);
}

// BindingData::Update: 1 = updated (href and components set), 0 = the setter refused,
// -1 = `href` does not parse (Node: CHECK(out), a process abort).
int32_t rifty_update(const char* href, size_t href_size, uint32_t action, const char* value,
                     size_t value_size) {
  std::string_view new_value_view(value, value_size);
  auto out = ada::parse<ada::url_aggregator>(std::string_view(href, href_size));
  if (!out) return -1;

  bool result{true};

  switch (action) {
    case kPathname: {
      result = out->set_pathname(new_value_view);
      break;
    }
    case kHash: {
      out->set_hash(new_value_view);
      break;
    }
    case kHost: {
      result = out->set_host(new_value_view);
      break;
    }
    case kHostname: {
      result = out->set_hostname(new_value_view);
      break;
    }
    case kHref: {
      result = out->set_href(new_value_view);
      break;
    }
    case kPassword: {
      result = out->set_password(new_value_view);
      break;
    }
    case kPort: {
      result = out->set_port(new_value_view);
      break;
    }
    case kProtocol: {
      result = out->set_protocol(new_value_view);
      break;
    }
    case kSearch: {
      out->set_search(new_value_view);
      break;
    }
    case kUsername: {
      result = out->set_username(new_value_view);
      break;
    }
    default:
      return -1;
  }

  if (!result) return 0;

  UpdateComponents(out->get_components(), out->type);
  href_out = std::string(out->get_href());
  return 1;
}

}  // extern "C"
