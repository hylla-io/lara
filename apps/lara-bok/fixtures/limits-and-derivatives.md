# Chapter 1. Limits

<!-- page 1 -->

## 1.1 Approaching a value

Think of a function f and a number a. We ask what happens to f(x) when x comes close to a but is not equal to a. If the values f(x) come as close as we like to one number L, that number L is called the limit of f at a, written lim_{x->a} f(x) = L.

The limit does not care about the value f(a) itself. The function may not even be defined at a. Only the values near a matter. For example, the function g(x) = (x^2 - 1)/(x - 1) has no value at x = 1, yet every value near 1 is close to 2. So lim_{x->1} g(x) = 2.

## 1.2 One-sided limits

Sometimes x can come close to a from the left only, or from the right only. The left limit, written lim_{x->a-} f(x), uses only values with x < a. The right limit, written lim_{x->a+} f(x), uses only values with x > a. The two-sided limit exists exactly when both one-sided limits exist and are equal.

Take the step function s(x), which is 0 for x < 0 and 1 for x >= 0. Its left limit at 0 is 0 and its right limit at 0 is 1. Since they differ, s has no limit at 0.

<!-- page 2 -->

## 1.3 Continuity

A function f is continuous at a when three things hold: f(a) is defined, the limit of f(x) as x approaches a exists, and that limit equals f(a). Continuity uses the limit to say that the graph has no jump or hole at a.

Polynomials are continuous at every point. The step function s is not continuous at 0, because it has no limit there.

Exercise 1.1. Find lim_{x->3} (x^2 - 9)/(x - 3).

Answer. Cancel the common factor x - 3 to get x + 3, so the limit is 6.

# Chapter 2. Derivatives

<!-- page 3 -->

## 2.1 The difference quotient

Let f be a function and a a point. The difference quotient (f(a + h) - f(a))/h is the slope of the line through two points of the graph: the point at a and the point at a + h. It measures the average rate of change of f over a step of size h.

As h shrinks, the second point slides toward the first. The difference quotient then tells us the slope of the graph at a single point, if it settles down.

## 2.2 The derivative

The derivative of f at a, written f'(a), is the limit of the difference quotient as h approaches 0:

f'(a) = lim_{h->0} (f(a + h) - f(a))/h.

When this limit exists we say f is differentiable at a. The derivative is the slope of the tangent line, and it is the instantaneous rate of change of f at a. So the derivative is built on the limit, and you must know limits before derivatives make sense.

<!-- page 4 -->

For example, take f(x) = x^2. The difference quotient is ((a + h)^2 - a^2)/h = 2a + h. As h approaches 0 this goes to 2a, so f'(a) = 2a.

## 2.3 Differentiable means continuous

A function with a derivative at a has no jump or hole there: it is continuous at a. The reverse is false: the absolute value function |x| is continuous at 0 but has no derivative there, because its left and right difference quotients approach -1 and 1.

Exercise 2.1. Find the derivative of f(x) = 3x at any point a.

Exercise 2.2. Show that the step function s is not differentiable at 0.
