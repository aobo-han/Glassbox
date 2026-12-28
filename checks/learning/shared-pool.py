"""Standalone local example: same symptom, waiting at two different places.

Run with Python 3. No Glassbox instrumentation or external services required.
"""

from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Lock, Thread
from time import perf_counter, sleep


def trial(workers, overlap, locked):
    export_ready, search_queued = Event(), Event()
    resource = Lock() if locked else nullcontext()
    times = {}

    def export():
        with resource:
            export_ready.set()
            if not search_queued.wait(4):
                raise TimeoutError("search never submitted")
            # Hold the export open for the same interval after search submission.
            sleep(0.25)
            times["release"] = perf_counter()

    def search():
        times["start"] = perf_counter()
        with resource:
            times["access"] = perf_counter()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path == "/export":
                task = pool.submit(export)
            elif self.path == "/search":
                times["submit"] = perf_counter()
                task = pool.submit(search)
                search_queued.set()
            else:
                return self.send_error(404)
            task.result(timeout=6)
            self.send_response(204)
            self.end_headers()

    def request(path):
        client = HTTPConnection(*server.server_address, timeout=8)
        try:
            client.request("GET", path)
            if client.getresponse().status != 204:
                raise RuntimeError(path)
        finally:
            client.close()

    with ThreadPoolExecutor(workers) as pool, ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        listener = Thread(target=server.serve_forever, args=(0.03,))
        listener.start()
        try:
            with ThreadPoolExecutor(2) as clients:
                if overlap:
                    pending = clients.submit(request, "/export")
                    if not export_ready.wait(4):
                        raise TimeoutError("export never started")
                request("/search")
                if overlap:
                    pending.result()
        finally:
            server.shutdown()
            listener.join()

    queue_ms = 1000 * (times["start"] - times["submit"])
    inside_ms = 1000 * (times["access"] - times["start"])
    order = " -> ".join(sorted(times, key=times.get))
    print(f"{workers:>3}   {str(overlap):<5}    {str(locked):<5}   {queue_ms:7.2f}   {inside_ms:7.2f}   {order}")


if __name__ == "__main__":
    print("pool  overlap  lock    queue_ms  inside_ms  event order (release = end of export hold)")
    for case in [(1, False, False), (1, True, False), (2, True, False),
                 (2, True, True), (3, True, True)]:
        trial(*case)
