// Command replay processes one JSON request per line in a single fake session.
package main

import (
	"bufio"
	"fmt"
	"os"

	"github.com/asabla/Doodle/contracts/v1/fake"
)

func main() {
	service := fake.New()

	lines := bufio.NewScanner(os.Stdin)
	for lines.Scan() {
		response, err := service.Call(lines.Bytes())
		if err != nil {
			fail(err)
		}

		if _, err := fmt.Println(string(response)); err != nil {
			fail(err)
		}
	}

	if err := lines.Err(); err != nil {
		fail(err)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
