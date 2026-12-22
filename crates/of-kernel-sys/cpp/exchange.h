// OpenCASCADE's data exchange and XCAF application keep global state (the
// static parameters, the reader and writer controllers, the open documents),
// so only one thread may be in them at a time. Take an ExchangeLock at the top
// of every function that reads or writes STEP or IGES or holds a document.
#pragma once

#include <mutex>

namespace ofk {

class ExchangeLock {
public:
  ExchangeLock() : guard(mutex()) {}

private:
  static std::recursive_mutex &mutex() {
    static std::recursive_mutex m;
    return m;
  }
  std::lock_guard<std::recursive_mutex> guard;
};

} // namespace ofk
