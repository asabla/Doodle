package testkit

import (
	"context"
	"io"
)

// Worker emits fixed chunks followed by a scripted outcome. A cancelled job or
// failed write takes precedence over that outcome.
type Worker struct {
	Chunks []string
	Err    error
}

func (w Worker) Run(ctx context.Context, dst io.Writer) error {
	for _, chunk := range w.Chunks {
		if err := ctx.Err(); err != nil {
			return err
		}

		n, err := io.WriteString(dst, chunk)
		if err != nil {
			return err
		}

		if n != len(chunk) {
			return io.ErrShortWrite
		}
	}

	if err := ctx.Err(); err != nil {
		return err
	}

	return w.Err
}

type limitedWriter struct {
	dst  io.Writer
	left int
}

// Truncate accepts at most limit bytes over all writes. The first byte beyond
// the limit triggers io.ErrShortWrite. Use one writer per stream.
func Truncate(dst io.Writer, limit int) io.Writer {
	return &limitedWriter{dst: dst, left: max(0, limit)}
}

func (w *limitedWriter) Write(data []byte) (int, error) {
	if len(data) == 0 {
		return 0, nil
	}

	if w.left == 0 {
		return 0, io.ErrShortWrite
	}

	n, err := w.dst.Write(data[:min(len(data), w.left)])

	w.left -= n
	if err == nil && n < len(data) {
		err = io.ErrShortWrite
	}

	return n, err
}
